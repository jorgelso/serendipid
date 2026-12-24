"""
Find the famous accounts among the people you follow who don't follow you
back, and add them to the config's `famous_accounts` list (in
config/user_config.json), which the web app's /followers page lists
separately. "Famous" = at least --threshold followers (default 20,000).

Uses the latest followers and following snapshots (core/followers.py) and
looks each candidate up on Instagram with instaloader: anonymously, or
through the backend's saved login session (backend/.instaloader_session)
when there is one.

Lookups are slow on purpose (--delay seconds apart) so Instagram doesn't
flag the account. Every result is cached in uploads/followers/profile_counts.json,
so a run that stops (Ctrl+C, or Instagram saying "please wait") resumes
where it left off, and accounts are never looked up twice unless --recheck.

Usage:
    .venv/bin/python scripts/find_famous_accounts.py
    .venv/bin/python scripts/find_famous_accounts.py --limit 50 --delay 10
    .venv/bin/python scripts/find_famous_accounts.py --dry-run   # don't write the config
"""

import argparse
import json
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core import app_config, followers  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent
SESSION_FILE = BACKEND_DIR / ".instaloader_session"
CACHE_FILE = followers.UPLOAD_DIR / "profile_counts.json"


def _load_cache() -> dict:
    if CACHE_FILE.exists():
        return json.loads(CACHE_FILE.read_text(encoding="utf-8"))
    return {}


def _save_cache(cache: dict) -> None:
    CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache, indent=1, sort_keys=True), encoding="utf-8")
    tmp.replace(CACHE_FILE)


def _instaloader():
    """Anonymous by default (works with instaloader >= 4.16.1); uses the saved
    login session instead when one exists."""
    import instaloader
    from instagram.instagram_downloader import _load_credentials

    L = instaloader.Instaloader(quiet=True, max_connection_attempts=1)
    username, _ = _load_credentials()
    if SESSION_FILE.exists() and username:
        L.load_session_from_file(username, str(SESSION_FILE))
        if not L.test_login():
            sys.exit("The saved Instagram session has expired. Re-run instagram/instagram_login.py, "
                     "or delete backend/.instaloader_session to look up anonymously.")
        print(f"Using the logged-in session (@{username}).")
    else:
        print("Looking up anonymously.")
    return instaloader, L


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--threshold", type=int, default=20_000, help="Followers needed to count as famous.")
    parser.add_argument("--delay", type=float, default=6.0, help="Seconds between lookups (±30%% jitter).")
    parser.add_argument("--limit", type=int, default=0, help="Stop after this many lookups (0 = all).")
    parser.add_argument("--recheck", action="store_true", help="Look up accounts already in the cache again.")
    parser.add_argument("--dry-run", action="store_true", help="Report only; don't update famous_accounts.")
    args = parser.parse_args()

    try:
        rel = followers.relationship()
    except LookupError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
    candidates = [e["username"] for e in rel["not_following_back"] + rel["famous_not_following_back"]]

    cache = _load_cache()
    todo = [u for u in candidates if args.recheck or u not in cache]
    if args.limit:
        todo = todo[: args.limit]
    print(f"{len(candidates)} accounts don't follow you back; {len(todo)} to look up "
          f"(~{len(todo) * args.delay / 60:.0f} min).")

    stopped = None
    if todo:
        instaloader, L = _instaloader()
        try:
            for i, username in enumerate(todo, 1):
                try:
                    profile = instaloader.Profile.from_username(L.context, username)
                    cache[username] = {
                        "followers": profile.followers,
                        "verified": profile.is_verified,
                        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    }
                    print(f"[{i}/{len(todo)}] @{username}: {profile.followers:,}"
                          f"{' (verified)' if profile.is_verified else ''}")
                except instaloader.exceptions.ProfileNotExistsException:
                    cache[username] = {"followers": None, "missing": True,
                                       "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
                    print(f"[{i}/{len(todo)}] @{username}: not found (renamed or deleted)")
                except (instaloader.exceptions.ConnectionException,
                        instaloader.exceptions.LoginRequiredException) as e:
                    stopped = f"Instagram refused a lookup ({e}). Stopping; re-run later to resume."
                    break
                _save_cache(cache)
                if i < len(todo):
                    time.sleep(args.delay * random.uniform(0.7, 1.3))
        except KeyboardInterrupt:
            stopped = "Interrupted; re-run to resume."
        _save_cache(cache)

    famous = sorted(
        u for u in candidates
        if (cache.get(u) or {}).get("followers") is not None and cache[u]["followers"] >= args.threshold
    )
    current = app_config.get()["famous_accounts"]
    merged = sorted({u.casefold() for u in current} | set(famous))
    added = len(merged) - len({u.casefold() for u in current})
    print(f"\n{len(famous)} of the checked accounts have ≥ {args.threshold:,} followers.")
    if args.dry_run:
        print("Dry run: famous_accounts not updated.")
    elif added:
        app_config.import_config({"famous_accounts": merged})
        print(f"Added {added} to famous_accounts in config/user_config.json ({len(merged)} total).")
    else:
        print("famous_accounts already up to date.")
    if stopped:
        print(stopped)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
