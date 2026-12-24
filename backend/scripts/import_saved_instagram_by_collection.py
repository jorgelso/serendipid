#!/usr/bin/env python3
"""
Bulk-import an Instagram "Download Your Information" JSON export into a local
Serendipid backend, same as import_saved_instagram.py, but processes reels in
collection-priority order: everything in the --priority-folder collection
(default: priority_folder from the config, see core/app_config.py) is analyzed first, then every other collection in its
original relative order from the export file.

Everything else is import_saved_instagram.py's run_import() — this script only
supplies the ordering (must be run from this directory, or via its absolute
path, so that sibling-module import works) and shares the same
resumable state file by default, so runs of either script are safe to
interleave — a URL already marked "success" is skipped regardless of which
script processed it.

Also reuses import_saved_instagram.py's --reverse-collections (default: OFF)
and --all-posts-file (real save-date lookup, see that script's docstring for
the full two-file explanation) — reversal is applied before the priority
reorder below, since the two are independent: reversal fixes each
collection's own internal order, priority-reordering only decides which
collection is scheduled first.

Usage:
    python import_saved_instagram_by_collection.py <export.json-or-dir> --dry-run
    python import_saved_instagram_by_collection.py <export.json-or-dir> --priority-folder "My Folder"
    python import_saved_instagram_by_collection.py <export.json-or-dir>
"""

from __future__ import annotations

from typing import List, Optional, Tuple

from import_saved_instagram import build_arg_parser as _base_arg_parser, run_import
from core import app_config  # import_saved_instagram put backend/ on sys.path

DEFAULT_PRIORITY_FOLDER = app_config.priority_folder()


def reorder_by_collection_priority(
    records: List[Tuple[str, str, str, List[str]]],
    priority_folder: Optional[str] = DEFAULT_PRIORITY_FOLDER,
) -> List[Tuple[str, str, str, List[str]]]:
    """Stable-partition (folder, url, caption, hashtags) records so every
    record whose folder case-insensitively matches priority_folder (after
    stripping whitespace) comes first, in original relative order, followed
    by every other record, also in original relative order. Internal order
    within each collection is untouched.

    Feeding the result into group_by_url() unmodified naturally yields
    first-seen url ordering with priority_folder's URLs first, even for a
    URL that also belongs to another (later) collection.
    """
    if not priority_folder:
        return list(records)
    priority_key = priority_folder.strip().lower()
    priority_records = [r for r in records if r[0].strip().lower() == priority_key]
    other_records = [r for r in records if r[0].strip().lower() != priority_key]
    if not priority_records:
        print(
            f"[WARN] No records found for priority folder '{priority_folder}'; "
            f"falling back to original collection order."
        )
    return priority_records + other_records


def build_arg_parser():
    p = _base_arg_parser(description=__doc__)
    p.add_argument(
        "--priority-folder",
        default=DEFAULT_PRIORITY_FOLDER,
        help=f"Collection to schedule first, case-insensitive (default: {DEFAULT_PRIORITY_FOLDER or 'none'}, from the config)",
    )
    return p


def main() -> None:
    args = build_arg_parser().parse_args()
    run_import(
        args,
        reorder=lambda records: reorder_by_collection_priority(records, priority_folder=args.priority_folder),
        priority_folder=args.priority_folder,
    )


if __name__ == "__main__":
    main()
