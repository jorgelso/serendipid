"""
Loads backend/.env into the process environment.

Import this and call load_env_file() BEFORE importing any other local
module: several read env vars at import time (core.database's
DATABASE_PATH, core.model_router's model ids), so loading .env after them
is too late. This module therefore imports nothing but the standard
library.

Hand-rolled instead of adding python-dotenv as a dependency for ~15 lines of
parsing. Shared by api_common.py (the API server), main.py (the analysis
subprocess, which normally inherits the server's environment — this is its
safety net for `python main.py <url>` run standalone) and
scripts/rescan_post.py.
"""

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent


def load_env_file(env_path: Path = None) -> None:
    """Load backend/.env, if present. Real environment variables always take
    precedence — this only fills in what's not already set, so it's a no-op
    for anyone not using a .env file."""
    env_path = env_path or (BACKEND_DIR / ".env")
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)
