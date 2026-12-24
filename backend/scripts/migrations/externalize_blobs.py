#!/usr/bin/env python3
"""
One-off: move thumbnails and embeddings out of the `analyses` rows.

Before this, every post's row held its thumbnail as a base64 data URI
(~170 KB) and its embedding as JSON text (~30 KB). That is most of the
database file, it is read whenever posts are listed or sorted, and the
thumbnails were sent again inside every /export.

After it:
  - each thumbnail is a file, static/thumbnails/<shortcode>.<ext>, and the
    row holds its "/static/thumbnails/..." path (core/thumbnail_store.py);
  - each embedding is a row in the post_embeddings table and
    analyses.embedding is '' (core/db/base.py's EMBEDDING_SQL).

New saves already use this layout, and the backend reads both layouts, so
running this is optional — it only converts the rows saved before.

Safe to run more than once: rows already converted are skipped. It refuses
to run while anything else has the database open (stop the backend first),
and it writes a full backup next to the database before changing anything.
To undo: stop the backend and copy that backup over the database file.

Usage:
    cd backend
    .venv/bin/python scripts/migrations/externalize_blobs.py --dry-run
    .venv/bin/python scripts/migrations/externalize_blobs.py
    .venv/bin/python scripts/migrations/externalize_blobs.py --no-vacuum   # keep the file size, skip the rewrite
"""

import argparse
import hashlib
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from core.env_file import load_env_file  # noqa: E402

load_env_file()  # DATABASE_PATH may be set in backend/.env

from core import thumbnail_store  # noqa: E402
from core.db.base import DB_PATH, EMBEDDING_SQL  # noqa: E402

COMMIT_EVERY = 200


def mb(path: Path) -> str:
    return f"{path.stat().st_size / 1e6:.1f} MB" if path.exists() else "missing"


def open_exclusive(db_path: Path) -> sqlite3.Connection:
    """Open the database holding an exclusive lock for as long as this
    process lives, or exit if another process has it open."""
    conn = sqlite3.connect(str(db_path), timeout=2.0)
    try:
        conn.execute("PRAGMA locking_mode=EXCLUSIVE")
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("COMMIT")
    except sqlite3.OperationalError as e:
        conn.close()
        sys.exit(
            f"Another process has {db_path.name} open ({e}).\n"
            "Stop the backend (and any import or rescan script) and run this again."
        )
    return conn


def embeddings_fingerprint(conn) -> str:
    """Same recipe as Database.get_embeddings_fingerprint(), over every post
    (hidden ones too) — must be identical before and after."""
    h = hashlib.sha256()
    for shortcode, length, prefix in conn.execute(
        f"SELECT shortcode, length({EMBEDDING_SQL}), substr({EMBEDDING_SQL}, 1, 64) "
        f"FROM analyses WHERE {EMBEDDING_SQL} != '' ORDER BY shortcode"
    ):
        h.update(f"{shortcode}\0{length}\0{prefix}\n".encode("utf-8"))
    return h.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0].strip())
    parser.add_argument("--dry-run", action="store_true", help="report what would be moved, change nothing")
    parser.add_argument("--no-vacuum", action="store_true", help="skip the final VACUUM (file keeps its size)")
    parser.add_argument("--no-backup", action="store_true", help="skip the backup (only if you made your own)")
    args = parser.parse_args()

    db_path = Path(DB_PATH)
    if not db_path.exists():
        sys.exit(f"No database at {db_path}")

    conn = open_exclusive(db_path)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS post_embeddings (shortcode TEXT PRIMARY KEY, embedding TEXT NOT NULL)"
    )
    conn.commit()

    total = conn.execute("SELECT count(*) FROM analyses").fetchone()[0]
    inline_thumbs = conn.execute("SELECT count(*) FROM analyses WHERE thumbnail LIKE 'data:%'").fetchone()[0]
    inline_embs = conn.execute(
        "SELECT count(*) FROM analyses WHERE embedding IS NOT NULL AND embedding != ''"
    ).fetchone()[0]
    print(f"Database: {db_path} ({mb(db_path)})")
    print(f"Posts: {total} | inline thumbnails: {inline_thumbs} | embeddings still in the row: {inline_embs}")
    print(f"Thumbnail folder: {thumbnail_store.THUMBNAILS_DIR}")

    if args.dry_run:
        print("Dry run — nothing changed.")
        conn.close()
        return 0
    if inline_thumbs == 0 and inline_embs == 0:
        print("Nothing to move.")
        conn.close()
        return 0

    # --- 1. backup -------------------------------------------------------
    if not args.no_backup:
        backup_path = db_path.with_name(f"{db_path.name}.before-externalize-{datetime.now():%Y%m%d%H%M%S}.bak")
        print(f"Backing up to {backup_path} ...")
        dest = sqlite3.connect(str(backup_path))
        conn.backup(dest)
        check = dest.execute("PRAGMA quick_check").fetchone()[0]
        copied = dest.execute("SELECT count(*) FROM analyses").fetchone()[0]
        dest.close()
        if check != "ok" or copied != total:
            sys.exit(f"Backup did not verify (check={check}, posts={copied}/{total}) — nothing was changed.")
        print(f"  backup ok ({mb(backup_path)}, {copied} posts)")

    fingerprint_before = embeddings_fingerprint(conn)
    with_embedding_before = conn.execute(
        f"SELECT count(*) FROM analyses WHERE {EMBEDDING_SQL} != ''"
    ).fetchone()[0]

    # --- 2. thumbnails -> files -----------------------------------------
    moved = skipped = 0
    shortcodes = [r[0] for r in conn.execute("SELECT shortcode FROM analyses WHERE thumbnail LIKE 'data:%'")]
    for i, shortcode in enumerate(shortcodes, 1):
        uri = conn.execute("SELECT thumbnail FROM analyses WHERE shortcode = ?", (shortcode,)).fetchone()[0]
        decoded = thumbnail_store.decode_data_uri(uri)
        path = thumbnail_store.externalize_thumbnail(shortcode, uri) if decoded else uri
        if decoded is None or path == uri:
            skipped += 1  # not a base64 raster image, or the file couldn't be written: left as it is
            continue
        written = Path(thumbnail_store.THUMBNAILS_DIR) / path.rsplit("/", 1)[1]
        if written.read_bytes() != decoded[1]:
            sys.exit(f"{shortcode}: the file written does not match the stored image — stopped. "
                     "Rows already moved are fine; the rest are untouched.")
        conn.execute("UPDATE analyses SET thumbnail = ? WHERE shortcode = ?", (path, shortcode))
        moved += 1
        if i % COMMIT_EVERY == 0:
            conn.commit()
            print(f"  thumbnails: {i}/{len(shortcodes)}")
    conn.commit()
    print(f"Thumbnails: {moved} written to files, {skipped} left inline")

    # --- 3. embeddings -> side table ------------------------------------
    conn.execute(
        "INSERT OR IGNORE INTO post_embeddings (shortcode, embedding) "
        "SELECT shortcode, embedding FROM analyses WHERE embedding IS NOT NULL AND embedding != ''"
    )
    # Only blank a row whose vector is now provably in the side table. (A row
    # with a different vector already there was re-embedded after the new
    # layout came in: the side table is the newer one and wins.)
    conn.execute(
        "UPDATE analyses SET embedding = '' WHERE embedding IS NOT NULL AND embedding != '' "
        "AND shortcode IN (SELECT shortcode FROM post_embeddings)"
    )
    conn.commit()

    # --- 4. verify -------------------------------------------------------
    problems = []
    left = conn.execute(
        "SELECT count(*) FROM analyses WHERE embedding IS NOT NULL AND embedding != ''"
    ).fetchone()[0]
    if left:
        problems.append(f"{left} embeddings still in the row")
    with_embedding_after = conn.execute(f"SELECT count(*) FROM analyses WHERE {EMBEDDING_SQL} != ''").fetchone()[0]
    if with_embedding_after != with_embedding_before:
        problems.append(f"posts with an embedding: {with_embedding_before} before, {with_embedding_after} after")
    if embeddings_fingerprint(conn) != fingerprint_before:
        problems.append("embedding fingerprint changed")
    if conn.execute("SELECT count(*) FROM analyses").fetchone()[0] != total:
        problems.append("post count changed")
    missing_files = [
        sc for sc, thumb in conn.execute(
            "SELECT shortcode, thumbnail FROM analyses WHERE thumbnail LIKE '/static/thumbnails/%'")
        if not (Path(thumbnail_store.THUMBNAILS_DIR) / thumb.rsplit("/", 1)[1]).is_file()
    ]
    if missing_files:
        problems.append(f"{len(missing_files)} thumbnail paths without a file (e.g. {missing_files[:3]})")
    still_inline = conn.execute("SELECT count(*) FROM analyses WHERE thumbnail LIKE 'data:%'").fetchone()[0]
    if still_inline != skipped:
        problems.append(f"{still_inline} inline thumbnails remain, expected {skipped}")

    if problems:
        print("VERIFICATION FAILED:")
        for p in problems:
            print(f"  - {p}")
        print("The database was not compacted. Restore the backup to undo.")
        conn.close()
        return 1
    print(f"Embeddings: {with_embedding_after} in post_embeddings, fingerprint unchanged")

    # --- 5. reclaim the space -------------------------------------------
    if not args.no_vacuum:
        print("Compacting the database file (VACUUM) ...")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.execute("VACUUM")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    check = conn.execute("PRAGMA quick_check").fetchone()[0]
    conn.close()
    print(f"Integrity check: {check}")
    print(f"Done. Database is now {mb(db_path)}.")
    return 0 if check == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
