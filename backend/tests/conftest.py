"""
Shared pytest setup.

Everything here runs before any backend module is imported, which matters:
core.database reads DATABASE_PATH at import time, and the model router
writes its ranking state next to the real config. The suite must never
touch the real library or the real router state, so both are pointed at a
throwaway directory first.
"""

import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
_TMP = Path(tempfile.mkdtemp(prefix="serendipid-tests-"))

os.environ["DATABASE_PATH"] = str(_TMP / "test.db")
os.environ.pop("ANALYSIS_MODE", None)

sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(BACKEND_DIR / "scripts"))

# Manual scripts that talk to a server already running on :5050 — run them
# with `python`, not pytest.
collect_ignore = ["test_api.py", "test_db.py"]

import pytest  # noqa: E402

import core.model_router as _router_module  # noqa: E402
import core.router.failures as _router_failures  # noqa: E402
import core.router.free_models as _router_free_models  # noqa: E402
import core.router.registry as _router_registry  # noqa: E402

_ROUTER_FILES = {
    "CONFIG_DIR": _TMP / "config",
    "RANKINGS_FILE": _TMP / "config" / "model_rankings.json",
    "OPENROUTER_FREE_CACHE_FILE": _TMP / "config" / "openrouter_free_models.json",
    "API_KEYS_FILE": _TMP / "config" / ".api_keys",
}
for _module in (_router_module, _router_failures, _router_free_models, _router_registry):
    for _name, _path in _ROUTER_FILES.items():
        if hasattr(_module, _name):
            setattr(_module, _name, _path)

# Thumbnails are written to disk by save_analysis(); keep them out of the
# real static/thumbnails/.
import core.thumbnail_store as _thumbnail_store  # noqa: E402

_thumbnail_store.THUMBNAILS_DIR = _TMP / "static" / "thumbnails"

# No background refresh thread, no startup banner, no network.
_router_module.ModelRouter._auto_refresh_loop = lambda self: None
_router_module.ModelRouter._print_startup_status = lambda self: None


@pytest.fixture(scope="session")
def tmp_root() -> Path:
    return _TMP


@pytest.fixture(scope="session")
def db():
    from core.database import DB_PATH, get_db

    assert str(DB_PATH).startswith(str(_TMP)), "tests must not open the real database"
    return get_db()


@pytest.fixture
def router_module():
    """core.model_router with a clean ranking file."""
    _ROUTER_FILES["RANKINGS_FILE"].unlink(missing_ok=True)
    return _router_module


def make_post(db, shortcode, **overrides):
    """Save a minimal analysed post and return its shortcode."""
    fields = dict(
        url=f"https://www.instagram.com/reel/{shortcode}/",
        username="someone",
        title=f"Title {shortcode}",
        summary="A summary.",
        tags=["one", "two"],
        music="",
        category=["Other"],
        visual_analysis="what is on screen",
        audio_transcription="what is said",
        text_analysis="what is written",
    )
    fields.update(overrides)
    assert db.save_analysis(shortcode, **fields)
    return shortcode
