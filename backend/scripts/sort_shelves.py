#!/usr/bin/env python3
"""
Sort saved posts onto the Creativity section's Style and Recommendations
tabs; see core/creative/shelves.py.

Only posts not sorted yet are sent to the model, and every batch is saved as
it returns, so stopping and running it again continues where it left off.
Posts the model skipped or answered badly are picked up by the next run.
Hidden posts and posts in sensitive folders are never sent.

Usage:
    cd backend
    .venv/bin/python scripts/sort_shelves.py              # every unsorted post
    .venv/bin/python scripts/sort_shelves.py --limit 100  # only the newest 100
    .venv/bin/python scripts/sort_shelves.py --dry-run --limit 50  # print the answers, save nothing
                                                          # (still calls the model)
"""

import argparse
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core.creative.shelves import sort_posts
from core.database import get_db


def label(answer: dict) -> str:
    return "/".join(v for v in (answer["shelf"], answer["kind"], answer["medium"]) if v)


def main() -> None:
    parser = argparse.ArgumentParser(description="Sort saved posts onto the Style and Recommendations tabs.")
    parser.add_argument("--dry-run", action="store_true", help="print the answers without saving them")
    parser.add_argument("--limit", type=int, help="only the newest N unsorted posts")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be a positive number")

    db = get_db()
    if not db.is_connected():
        sys.exit("[ERROR] Could not connect to database.")

    posts = db.get_unsorted_posts(args.limit)
    print(f"{len(posts)} unsorted post(s).")
    counts, seen = Counter(), 0

    def on_batch(batch, answers, error):
        nonlocal seen
        seen += len(batch)
        counts.update(label(a) for a in answers.values())
        print(f"[{seen}/{len(posts)}] sorted {len(answers)} of {len(batch)}" + (f", failed: {error}" if error else ""),
              flush=True)
        if args.dry_run:
            for post in batch:
                if post["shortcode"] in answers:
                    print(f"  {label(answers[post['shortcode']])}: {post['title']}")

    result = sort_posts(db, posts, dry_run=args.dry_run, on_batch=on_batch)
    for name, count in counts.most_common():
        print(f"{count:6}  {name}")
    print(f"Done. {result['sorted']} sorted{' (not saved)' if args.dry_run else ''}, "
          f"{result['unsorted']} left for the next run.")


if __name__ == "__main__":
    main()
