"""
Store Instagram followers_N.json / following.json export files as follower
snapshots from the command line — the same thing the web app's /followers
upload does (see core/followers.py). Files passed in one run become one
snapshot per kind, dated by --taken-at or else the newest file's mtime.

Usage:
    .venv/bin/python scripts/import_followers.py uploads/followers/followers_1.json uploads/followers/following.json
    .venv/bin/python scripts/import_followers.py --taken-at 2026-06-01 old/followers_1.json old/following.json
"""

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core import followers  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--taken-at", help="When the export was downloaded (ISO date). Default: newest file's mtime.")
    args = parser.parse_args()

    taken_at = args.taken_at or datetime.fromtimestamp(
        max(f.stat().st_mtime for f in args.files), tz=timezone.utc
    ).isoformat()
    payload = [(f.name, json.loads(f.read_text(encoding="utf-8"))) for f in args.files]

    # Files already inside uploads/followers/ are kept where they are rather
    # than copied there a second time.
    in_upload_dir = all(f.resolve().parent == followers.UPLOAD_DIR for f in args.files)
    try:
        created = followers.import_files(payload, taken_at, keep_raw=not in_upload_dir)
    except followers.FollowerExportError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
    for s in created:
        print(f"Snapshot #{s['id']}: {s['count']} {s['kind']} as of {s['taken_at']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
