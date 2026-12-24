"""
Follower snapshots: store Instagram's "Followers and following" export files
over time and diff them, to see who stopped following you (and who you no
longer follow, and who doesn't follow you back).

Instagram's "Download your information" export ships these as:
  - followers_1.json (followers_2.json, ... for large accounts): a top-level
    list of {"title": "", "string_list_data": [{"href", "value", "timestamp"}]}
  - following.json: {"relationships_following": [{"title": <username>,
    "string_list_data": [{"href": ".../_u/<username>", "timestamp"}]}]}
Both shapes are parsed tolerantly: the username comes from `value`, else
`title`, else the last path segment of `href`.

Each upload becomes one snapshot per kind (several followers_N.json files in
the same upload are merged into one followers snapshot). Tables live in
core/database.py's _create_tables(); this module is their only reader/writer.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional

from core import app_config
from core.database import get_db

KINDS = ("followers", "following")

UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads" / "followers"

_SAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


class FollowerExportError(ValueError):
    """The uploaded JSON isn't a followers/following export."""


# ── Parsing ──────────────────────────────────────────────────────────────────

def _username_from(entry: dict) -> Optional[str]:
    items = entry.get("string_list_data") or [{}]
    first = items[0] if isinstance(items, list) and items and isinstance(items[0], dict) else {}
    name = (first.get("value") or entry.get("title") or "").strip()
    if not name:
        href = (first.get("href") or "").rstrip("/")
        name = href.rsplit("/", 1)[-1] if href else ""
    name = name.lstrip("@").strip().lower()
    return name or None


def _entry_from(entry: Any) -> Optional[dict]:
    if not isinstance(entry, dict):
        return None
    username = _username_from(entry)
    if not username:
        return None
    items = entry.get("string_list_data") or [{}]
    first = items[0] if isinstance(items, list) and items and isinstance(items[0], dict) else {}
    ts = first.get("timestamp")
    return {
        "username": username,
        "href": f"https://www.instagram.com/{username}",
        "followed_at": int(ts) if isinstance(ts, (int, float)) else None,
    }


def parse_export(data: Any) -> tuple[str, list[dict]]:
    """Return (kind, entries) for one export file's parsed JSON."""
    if isinstance(data, list):
        kind, raw = "followers", data
    elif isinstance(data, dict) and isinstance(data.get("relationships_following"), list):
        kind, raw = "following", data["relationships_following"]
    elif isinstance(data, dict) and isinstance(data.get("relationships_followers"), list):
        kind, raw = "followers", data["relationships_followers"]
    else:
        keys = ", ".join(list(data.keys())[:5]) if isinstance(data, dict) else type(data).__name__
        raise FollowerExportError(
            "Not a followers_N.json or following.json file "
            f"(found: {keys or 'empty object'})."
        )

    by_name: dict[str, dict] = {}
    for item in raw:
        entry = _entry_from(item)
        if entry:
            by_name.setdefault(entry["username"], entry)
    if raw and not by_name:
        raise FollowerExportError("The file has entries, but no usernames could be read from them.")
    return kind, list(by_name.values())


# ── Storage ──────────────────────────────────────────────────────────────────

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def normalize_taken_at(value: Optional[str]) -> str:
    """Accept an ISO date/datetime (or empty) and return an ISO UTC string."""
    if not value:
        return _now_iso()
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as e:
        raise FollowerExportError(f"taken_at is not an ISO date: {value!r}") from e
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def _save_raw(filename: str, data: Any, stamp: str) -> str:
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe = _SAFE_NAME.sub("_", Path(filename or "export.json").name) or "export.json"
    target = UPLOAD_DIR / f"{stamp}_{safe}"
    n = 1
    while target.exists():
        n += 1
        target = UPLOAD_DIR / f"{stamp}-{n}_{safe}"
    target.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return target.name


def import_files(files: Iterable[tuple[str, Any]], taken_at: Optional[str] = None,
                 keep_raw: bool = True) -> list[dict]:
    """Parse (filename, json) pairs and store one snapshot per kind found.

    Raises FollowerExportError before writing anything if any file is not a
    followers/following export."""
    taken = normalize_taken_at(taken_at)
    grouped: dict[str, dict] = {}
    parsed = []
    for filename, data in files:
        try:
            kind, entries = parse_export(data)
        except FollowerExportError as e:
            raise FollowerExportError(f"{filename}: {e}") from e
        parsed.append((filename, data, kind, entries))
    if not parsed:
        raise FollowerExportError("No files were uploaded.")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for filename, data, kind, entries in parsed:
        group = grouped.setdefault(kind, {"entries": {}, "files": []})
        for e in entries:
            group["entries"].setdefault(e["username"], e)
        group["files"].append(_save_raw(filename, data, stamp) if keep_raw else filename)

    db = get_db()
    conn = db._conn
    created_ids = []
    with db._write_lock:
        for kind, group in grouped.items():
            cur = conn.execute(
                "INSERT INTO follower_snapshots (kind, taken_at, uploaded_at, source_files, count) "
                "VALUES (?, ?, ?, ?, ?)",
                (kind, taken, _now_iso(), json.dumps(group["files"]), len(group["entries"])),
            )
            snapshot_id = cur.lastrowid
            conn.executemany(
                "INSERT INTO follower_snapshot_entries (snapshot_id, username, href, followed_at) "
                "VALUES (?, ?, ?, ?)",
                [(snapshot_id, e["username"], e["href"], e["followed_at"])
                 for e in group["entries"].values()],
            )
            created_ids.append(snapshot_id)
        conn.commit()
    return [get_snapshot(i) for i in created_ids]


def _row_to_snapshot(row) -> dict:
    return {
        "id": row["id"],
        "kind": row["kind"],
        "taken_at": row["taken_at"],
        "uploaded_at": row["uploaded_at"],
        "source_files": json.loads(row["source_files"] or "[]"),
        "count": row["count"],
    }


def list_snapshots() -> list[dict]:
    rows = get_db()._conn.execute(
        "SELECT * FROM follower_snapshots ORDER BY taken_at DESC, id DESC"
    ).fetchall()
    return [_row_to_snapshot(r) for r in rows]


def get_snapshot(snapshot_id: int) -> Optional[dict]:
    row = get_db()._conn.execute(
        "SELECT * FROM follower_snapshots WHERE id = ?", (snapshot_id,)
    ).fetchone()
    return _row_to_snapshot(row) if row else None


def delete_snapshot(snapshot_id: int) -> bool:
    db = get_db()
    with db._write_lock:
        db._conn.execute("DELETE FROM follower_snapshot_entries WHERE snapshot_id = ?", (snapshot_id,))
        cur = db._conn.execute("DELETE FROM follower_snapshots WHERE id = ?", (snapshot_id,))
        db._conn.commit()
    return cur.rowcount > 0


def _entries(snapshot_id: int) -> dict[str, dict]:
    rows = get_db()._conn.execute(
        "SELECT username, href, followed_at FROM follower_snapshot_entries WHERE snapshot_id = ?",
        (snapshot_id,),
    ).fetchall()
    return {r["username"]: dict(r) for r in rows}


def _latest_id(kind: str) -> Optional[int]:
    row = get_db()._conn.execute(
        "SELECT id FROM follower_snapshots WHERE kind = ? ORDER BY taken_at DESC, id DESC LIMIT 1",
        (kind,),
    ).fetchone()
    return row["id"] if row else None


def _sorted(entries: Iterable[dict]) -> list[dict]:
    # Most recently followed first; entries without a timestamp last.
    return sorted(entries, key=lambda e: (-(e.get("followed_at") or 0), e["username"]))


# ── Comparisons ──────────────────────────────────────────────────────────────

def compare(old_id: int, new_id: int) -> dict:
    """Diff two snapshots of the same kind: who left and who arrived."""
    old, new = get_snapshot(old_id), get_snapshot(new_id)
    if not old or not new:
        raise LookupError("Snapshot not found.")
    if old["kind"] != new["kind"]:
        raise FollowerExportError("Both snapshots must be the same kind (followers or following).")

    old_e, new_e = _entries(old_id), _entries(new_id)
    removed = [old_e[u] for u in old_e.keys() - new_e.keys()]
    added = [new_e[u] for u in new_e.keys() - old_e.keys()]

    # For lost followers, flag whether you still follow them (per your most
    # recent following snapshot) — those are the ones worth acting on.
    following_id = _latest_id("following") if old["kind"] == "followers" else None
    if following_id:
        you_follow = _entries(following_id).keys()
        for e in removed:
            e["you_follow"] = e["username"] in you_follow

    return {
        "kind": old["kind"],
        "old": old,
        "new": new,
        "following_snapshot_id": following_id,
        "removed": _sorted(removed),
        "added": _sorted(added),
        "unchanged_count": len(old_e.keys() & new_e.keys()),
    }


def relationship(followers_id: Optional[int] = None, following_id: Optional[int] = None) -> dict:
    """Cross-check a followers snapshot against a following snapshot
    (defaults: the latest of each)."""
    followers_id = followers_id or _latest_id("followers")
    following_id = following_id or _latest_id("following")
    if not followers_id or not following_id:
        raise LookupError("Need at least one followers and one following snapshot.")
    fr, fg = get_snapshot(followers_id), get_snapshot(following_id)
    if not fr or not fg:
        raise LookupError("Snapshot not found.")
    if fr["kind"] != "followers" or fg["kind"] != "following":
        raise FollowerExportError("Pick a followers snapshot and a following snapshot.")

    followers, following = _entries(followers_id), _entries(following_id)
    # Celebrities (config's famous_accounts) aren't expected to follow back,
    # so they're split out rather than mixed in with people you know.
    # Re-read so a list just updated by scripts/find_famous_accounts.py (a
    # separate process) shows up without restarting the backend.
    app_config.reload()
    famous = app_config.famous_accounts()
    not_back = following.keys() - followers.keys()
    return {
        "followers": fr,
        "following": fg,
        "not_following_back": _sorted(following[u] for u in not_back - famous),
        "famous_not_following_back": _sorted(following[u] for u in not_back & famous),
        "you_dont_follow_back": _sorted(followers[u] for u in followers.keys() - following.keys()),
        "mutual_count": len(followers.keys() & following.keys()),
    }
