"""
Shared state and helpers for the Serendipid API.

Everything more than one route module needs lives here: the access token
and `verify_token`, the database handle, the analysis queue (admission lock,
`queue_worker`, the shared main.py command line), startup maintenance, and
the response-redaction helpers. The FastAPI app itself is assembled in api.py
from the routers under routes/; this module never imports either, so route
modules can import from it freely.
"""

# Must run before any other local module is imported — see core/env_file.py.
from core.env_file import load_env_file

load_env_file()

from fastapi import HTTPException, Header, Request
from typing import Optional
import subprocess
import sys
import os
import json
import logging
import secrets
import threading
import time
from pathlib import Path
from core.connectivity import is_online
from core.database import get_db
from core import sensitive
from core.access_token import generate_token as generate_api_token, read_token, write_token, mask as mask_token, TOKEN_FILE
from core.media_store import MEDIA_DIR
from core.run_logs import analysis_log_path, last_failure_reason, open_analysis_log

# The backend/ directory. Every path this server builds (static/, media/,
# config/, scripts/, uploads/, the main.py subprocess cwd) is relative to
# this, never to the module that happens to contain the code — route modules
# live one level down in routes/.
BACKEND_DIR = Path(__file__).resolve().parent

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    datefmt='%H:%M:%S'
)
logger = logging.getLogger(__name__)


# The port this API process itself listens on when run directly
# (`python api.py`, the uvicorn.run() call at the bottom of this file) — also
# hardcoded to the same value in start.py's PORT constant (5000 collides with
# macOS AirPlay Receiver, see start.py's comment). Not configurable via env
# var today. Kept as one named constant so the /instagram-export/jobs
# subprocess spawner (below) builds its --server-url from the same source of
# truth instead of a second hardcoded literal.
API_SELF_PORT = 5050

# Ceiling on how long a single Instagram analysis subprocess (main.py) is allowed
# to run before being force-killed. Default raised from the original 600s (10 min)
# to give slower hardware (e.g. a Raspberry Pi falling back to local Whisper when
# Groq is unavailable) enough headroom. Override via env var if needed.
ANALYSIS_SUBPROCESS_TIMEOUT = int(os.getenv("ANALYSIS_SUBPROCESS_TIMEOUT", "1200"))

# main.py reads its own copy of this (it's a separate subprocess) to decide
# whether to submit the combined-summary call to OpenAI's Batch API instead
# of calling it synchronously — see main.py and core/batch_processor.py.
# Read here too, only for /queue-status reporting and to know whether the
# exit-code-3 branches below are expected to ever fire.
ANALYSIS_MODE = os.getenv("ANALYSIS_MODE", "immediate").strip().lower()

def load_or_create_api_token():
    """Load the API token from token.txt, or create one if it's missing or
    in an outdated format. The token itself is never logged; run
    utils/manage_token.py to view it."""
    token = read_token()
    if token:
        logger.info("API token loaded from token.txt (%s)", mask_token(token))
        return token
    if TOKEN_FILE.exists():
        logger.warning("token.txt is not a valid %d-character token; generating a new one. "
                       "Update every client with the new token (utils/manage_token.py shows it).", 32)
    token = generate_api_token()
    write_token(token)
    logger.info("New API token written to token.txt (%s). View it with utils/manage_token.py.", mask_token(token))
    return token

API_TOKEN = load_or_create_api_token()


def current_api_token() -> str:
    """The live access token. Read it through this (not by importing
    API_TOKEN) anywhere outside this module: POST /reset/api-token replaces
    the token at runtime, and a name imported from here would keep the old
    value."""
    return API_TOKEN


def set_api_token(token: str) -> None:
    global API_TOKEN
    API_TOKEN = token

async def verify_token(request: Request, x_api_key: str = Header(None, description="Access Token for authentication")):
    """
    Verify authentication using the access token in the X-API-Key header.
    (Query-string tokens are not accepted: URLs end up in logs and history.)
    """
    actual_token = x_api_key or ""
    if not secrets.compare_digest(actual_token.encode(), current_api_token().encode()):
        logger.warning("Invalid Access Token attempt from IP: %s", request.client.host if hasattr(request, 'client') and request.client else 'unknown')
        raise HTTPException(
            status_code=401,
            detail="Invalid Access Token. Use the token from backend/token.txt."
        )
    return actual_token

# Request queue management (persistent)
max_concurrent = 1  # Process one post at a time - queue others sequentially

# Track active analysis subprocesses so they can be killed on delete
_active_processes: dict = {}        # shortcode -> subprocess.Popen
_active_processes_lock = threading.Lock()

# Guards the "is there capacity? -> claim it" admission decision shared by the
# /analyze fast path and queue_worker's background pickup. Without this, both
# can independently read get_processing()/get_queue() as having spare
# capacity at the same moment and both start a main.py subprocess, silently
# breaking the max_concurrent=1 guarantee below.
_queue_admission_lock = threading.Lock()

_STATIC_DIR = BACKEND_DIR / "static"
_THUMBNAILS_DIR = _STATIC_DIR / "thumbnails"
_THUMBNAILS_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)

# Module-level handle used by queue_worker() and a few helpers. get_db()
# only opens the connection and runs schema DDL — nothing here changes data.
db = get_db()


# Everything that changes state when the server starts lives in the two
# functions below and runs from the FastAPI lifespan handler (_lifespan),
# NOT at import time. It used to run on import, which meant anything that
# merely imported this module — `pytest tests/`, a REPL, a second uvicorn
# worker, and uvicorn's own re-import of "api:app" under `python api.py` —
# re-queued whatever the live server was analyzing, marked its running
# import job failed, and started an extra queue worker against the same
# database.
def _run_startup_maintenance():
    db = get_db()
    if not db.is_connected():
        return
    db.run_startup_maintenance()

    recovered = db.recover_interrupted_items()
    if recovered > 0:
        logger.info(f"🔄 Recovered {recovered} interrupted items from previous session")

    # Any /instagram-export/jobs row still 'running' from before this process
    # started is stale — its subprocess died with the previous process. The
    # underlying import_state.json resume state isn't affected.
    stale_jobs = db.mark_stale_import_jobs_failed()
    if stale_jobs > 0:
        logger.info(f"🔄 Marked {stale_jobs} stale import job(s) as failed (server restarted mid-run)")
    db.end_interrupted_creative_rounds()
    db.fail_creative_research()


# Check for any OpenAI batch jobs (ANALYSIS_MODE=batch) that completed while
# this backend was offline. Runs once at startup (not periodically — batch
# mode is checked on startup and on-demand only, see POST /batches/check
# below), each in a background thread so a slow OpenAI round-trip never
# delays server readiness. Three distinct pipelines, three distinct checks:
# first analysis (core/batch_processor.py), rescans
# (core/rescan_batch_processor.py) and scripts/score_eloquence.py --batch
# (core/eloquence_batch_processor.py).
def _startup_batch_check():
    try:
        from core.batch_processor import check_and_advance_batches
        result = check_and_advance_batches()
        logger.info(f"📦 Startup batch check: {result}")
    except Exception as e:
        logger.error(f"Startup batch check failed: {e}")


def _startup_rescan_batch_check():
    try:
        from core.rescan_batch_processor import check_and_advance_rescan_batches
        result = check_and_advance_rescan_batches()
        logger.info(f"📦 Startup rescan-batch check: {result}")
    except Exception as e:
        logger.error(f"Startup rescan-batch check failed: {e}")


def _startup_eloquence_batch_check():
    try:
        from core.eloquence_batch_processor import check_and_advance_eloquence_batches
        result = check_and_advance_eloquence_batches()
        logger.info(f"📦 Startup eloquence-batch check: {result}")
    except Exception as e:
        logger.error(f"Startup eloquence-batch check failed: {e}")


_background_started = False
_background_start_lock = threading.Lock()


def _resume_creative_jobs():
    """Continue the Creativity section's work where the last process stopped."""
    try:
        from core.creative import search, techniques
        from core.creative.jobs import runner
        runner.start(get_db())
        search.index_statements(get_db())  # what an earlier run could not index
        techniques.name_new(get_db())
    except Exception as e:
        logger.error(f"Creativity: could not resume the analysis: {e}")


def _start_background_work():
    """Start the batch checks and the queue worker — once per process."""
    global _background_started
    with _background_start_lock:
        if _background_started:
            return
        _background_started = True
    for check in (_startup_batch_check, _startup_rescan_batch_check, _startup_eloquence_batch_check):
        threading.Thread(target=check, daemon=True).start()
    threading.Thread(target=_resume_creative_jobs, daemon=True).start()
    threading.Thread(target=queue_worker, daemon=True).start()
    logger.info("✅ Background queue worker initialized")


def _main_py_cmd(url, caption=None, hashtags=None, date_saved=None,
                 media_folder=None, force=False) -> list:
    """argv for one `main.py` analysis subprocess. Shared by queue_worker()
    and _run_or_queue_analysis()'s inline path so the two can't drift apart
    on which per-item context (caption/hashtags/date_saved/media_folder/
    force) gets threaded through."""
    cmd = [sys.executable, "main.py", url]
    if media_folder:
        cmd += ["--media-folder", media_folder]
    if caption:
        cmd += ["--caption", caption]
    if hashtags:
        cmd += ["--hashtags", ",".join(hashtags)]
    if date_saved:
        cmd += ["--date-saved", date_saved]
    if force:
        cmd += ["--force"]
    return cmd


# Slots whose analysis has ended but whose queue row could not be updated
# (typically "database is locked"): shortcode -> (url, content_type) if the
# item should become a scheduled retry, or None if the row should just go.
# A row left at status='processing' holds the only slot and stalls the whole
# queue until a restart, so queue_worker() keeps retrying these.
_pending_releases: dict = {}
_pending_releases_lock = threading.Lock()


def _release_slot(shortcode: str, retry: Optional[tuple] = None) -> bool:
    """Take a finished item out of status='processing'.

    By default its queue row is removed. With retry=(url, content_type) the
    item was handed off by main.py (exit 2 or 3), which normally moved the
    row to 'retry' or 'batch' itself; only if it is still 'processing' is a
    retry scheduled here. If the write fails, queue_worker() tries again.
    """
    if retry is None:
        ok = db.remove_from_queue(shortcode)
    elif db.get_queue_status(shortcode) != "processing":
        ok = True
    else:
        ok = db.queue_for_retry(shortcode, retry[0], retry[1], "handoff_not_recorded", retry_hours=6)
    with _pending_releases_lock:
        if ok:
            _pending_releases.pop(shortcode, None)
        else:
            _pending_releases[shortcode] = retry
    if not ok:
        logger.warning(f"⚠️ [{shortcode}] Could not release its queue slot — will keep trying")
    return ok


def _retry_pending_releases():
    """Retry the releases that failed. Skips a row that has since left
    'processing': it no longer holds a slot, and may be a new request."""
    with _pending_releases_lock:
        pending = list(_pending_releases.items())
    for shortcode, retry in pending:
        with _queue_admission_lock:
            if db.get_queue_status(shortcode) != "processing":
                with _pending_releases_lock:
                    _pending_releases.pop(shortcode, None)
                continue
            if _release_slot(shortcode, retry):
                logger.info(f"🔓 [{shortcode}] Released its queue slot")


OFFLINE_CHECK_SECONDS = 60


# Background worker to process queue
def queue_worker():
    """Background thread that processes queued items automatically"""
    logger.info("🔧 Queue worker thread started")
    _retry_check_counter = 0
    offline = False  # set when an analysis failed and there is no internet
    
    while True:
        try:
            _retry_pending_releases()

            # Starting anything now would only fail it too. An outage used
            # to run through the whole queue and drop every item.
            if offline:
                if not is_online():
                    time.sleep(OFFLINE_CHECK_SECONDS)
                    continue
                offline = False
                logger.info("🌐 Back online — resuming the queue")

            # ── Periodic retry-queue drain (every ~2.5 min) ─────────────────
            _retry_check_counter += 1
            if _retry_check_counter >= 30:
                _retry_check_counter = 0
                ready = db.get_retry_ready()
                if ready:
                    logger.info(f"🔄 Promoting {len(ready)} retry-ready item(s) back to queue")
                    for r_item in ready:
                        logger.info(
                            f"   ↩ {r_item['shortcode']} "
                            f"(reason={r_item['reason']}, attempts={r_item['attempts']})"
                        )
                        db.add_to_queue(r_item['shortcode'], r_item['url'])

            # Check if we have capacity and claim the next queued item, if
            # any, atomically — held together so a concurrent /analyze fast
            # path can't slip in between the capacity check and the claim.
            item = None
            with _queue_admission_lock:
                processing = db.get_processing()
                if len(processing) < max_concurrent:
                    queue = db.get_queue()
                    if queue:
                        item = queue[0]  # Get first item
                        shortcode = item['shortcode']
                        url = item['url']
                        db.mark_processing(shortcode, url)

            if item:
                logger.info(f"📋 Queue alert: Processing next in queue")
                logger.info(f"📊 Queue status: {len(queue) - 1} remaining after this | Starting: {shortcode}")
                logger.info(f"📤 [{shortcode}] Starting analysis from queue...")

                # Run analysis
                try:
                    cmd = _main_py_cmd(
                        url, item.get('caption'), item.get('hashtags'),
                        item.get('date_saved'), item.get('media_folder'),
                        item.get('force', False),
                    )
                    # Output goes straight to logs/analysis/<shortcode>.log,
                    # not a pipe: nothing here reads it while it runs, and an
                    # undrained pipe blocks main.py once it has written more
                    # than the OS pipe buffer (it would then sit until the
                    # timeout below killed it). Unbuffered, so the file is
                    # complete even when the process gets killed.
                    run_log = open_analysis_log(shortcode)
                    try:
                        process = subprocess.Popen(
                            cmd,
                            cwd=BACKEND_DIR,
                            stdout=run_log or subprocess.DEVNULL,
                            stderr=subprocess.STDOUT,
                            env={**os.environ, 'PYTHONIOENCODING': 'utf-8', 'PYTHONUNBUFFERED': '1'},
                        )
                    finally:
                        if run_log:
                            run_log.close()  # the child has its own copy

                    # Register so delete_post can kill it
                    with _active_processes_lock:
                        _active_processes[shortcode] = process

                    # Wait for completion
                    try:
                        process.wait(timeout=ANALYSIS_SUBPROCESS_TIMEOUT)
                    except subprocess.TimeoutExpired:
                        logger.error(f"❌ [{shortcode}] Process timed out after {ANALYSIS_SUBPROCESS_TIMEOUT}s. Killing...")
                        process.kill()
                        process.wait()
                        with _active_processes_lock:
                            _active_processes.pop(shortcode, None)
                        _release_slot(shortcode)
                        continue

                    with _active_processes_lock:
                        _active_processes.pop(shortcode, None)

                    if process.returncode in (1, 2) and not is_online():
                        offline = True
                        logger.warning(f"🌐 No internet connection — queue paused, checking every "
                                       f"{OFFLINE_CHECK_SECONDS}s")

                    # If the post was deleted while processing, skip queue cleanup
                    # (delete_post already called remove_from_queue)
                    if process.returncode == -9 or process.returncode == -15:
                        logger.info(f"🛑 [{shortcode}] Analysis killed (post was deleted)")
                        # Killed by something else, the row is still here.
                        if db.get_queue_status(shortcode) == "processing":
                            _release_slot(shortcode)
                    elif process.returncode == 0:
                        logger.info(f"✅ Queue item completed: {shortcode}")
                        _release_slot(shortcode)
                    elif process.returncode == 2:
                        # main.py called queue_for_retry(), which set this
                        # row to status='retry'. Do NOT remove it — that row
                        # IS the scheduled retry, and deleting it loses the
                        # item for good (same rule as the inline path in
                        # _run_or_queue_analysis()).
                        logger.info(f"⏰ [{shortcode}] Left in retry queue — {last_failure_reason(shortcode)}")
                        _release_slot(shortcode, retry=(url, item.get('content_type') or 'instagram'))
                    elif process.returncode == 3:
                        # main.py submitted this item to OpenAI's Batch API
                        # (ANALYSIS_MODE=batch) — db.enqueue_batch_job() already
                        # set processing_queue.status='batch'. Do NOT remove it;
                        # core/batch_processor.check_and_advance_batches() (run
                        # on startup / POST /batches/check) finishes the item
                        # later and removes the row itself once saved.
                        logger.info(f"📦 [{shortcode}] Submitted to OpenAI batch — leaving as batch-pending")
                        _release_slot(shortcode, retry=(url, item.get('content_type') or 'instagram'))
                    elif offline:
                        # main.py didn't recognize it as a network failure,
                        # but with no internet that is the likely cause.
                        logger.warning(f"⏰ [{shortcode}] Failed while offline — will retry: "
                                       f"{last_failure_reason(shortcode)}")
                        _release_slot(shortcode, retry=(url, item.get('content_type') or 'instagram'))
                    else:
                        logger.error(f"❌ Queue item failed (rc={process.returncode}): {shortcode} — "
                                     f"{last_failure_reason(shortcode)} (full output: {analysis_log_path(shortcode)})")
                        _release_slot(shortcode)

                except Exception as e:
                    with _active_processes_lock:
                        _active_processes.pop(shortcode, None)
                    logger.error(f"❌ Error processing queue item {shortcode}: {e}")
                    _release_slot(shortcode)
            
            # Sleep before next check
            time.sleep(5)
            
        except Exception as e:
            logger.error(f"Queue worker error: {e}")
            time.sleep(10)


def resolve_client_env(x_client_env: Optional[str]) -> str:
    """Normalizes the optional `X-Client-Env` header used to tag
    post_views/search_queries rows as 'dev' or 'prod' — see the client_env
    migrations in core/database.py for the full rationale. Anything other
    than the literal string 'dev' (missing header, unrecognized value, the
    iOS app which has no dev/prod build distinction and never sends this)
    normalizes to 'prod', so a bug here fails toward *counting* a view/search
    as real rather than silently excluding real usage."""
    return "dev" if x_client_env == "dev" else "prod"


def _hidden_shortcodes(db) -> set:
    """Sensitive-folder shortcodes clients must not see right now — empty
    when the backend was started with --show-sensitive (core/sensitive.py)."""
    return set() if sensitive.show_sensitive() else db.get_sensitive_shortcodes()


def _redact_collections(collections, db):
    """Drop sensitive collections (unless --show-sensitive) and strip hidden
    shortcodes from every other collection's post_ids. Response-only — the
    stored rows keep their full membership."""
    hidden = _hidden_shortcodes(db)
    out = []
    for c in collections:
        if not c:
            continue
        if not sensitive.show_sensitive() and sensitive.is_sensitive_collection_name(c.get("name")):
            continue
        ids = c.get("post_ids")
        if hidden and isinstance(ids, str):
            try:
                ids = json.loads(ids)
            except Exception:
                ids = []
        if hidden and isinstance(ids, list):
            c = {**c, "post_ids": [sc for sc in ids if sc not in hidden]}
        out.append(c)
    return out


def _preserve_hidden_members(db, collection_id, post_ids):
    """Write-side twin of _redact_collections(): a client replacing a
    collection's post_ids never saw its hidden members, so keep them rather
    than letting a read-modify-write (e.g. the import scripts'
    ensure_post_in_collection()) silently drop them."""
    hidden = _hidden_shortcodes(db)
    existing = db.get_collection(collection_id) if hidden else None
    if not existing:
        return post_ids
    kept = [sc for sc in existing.get("post_ids") or [] if sc in hidden and sc not in post_ids]
    return list(post_ids) + kept


# ─────────────────────────────────────────────────────────────────────────
# Instagram export import (serendipid-web's /import page)
#
# Deliberately a distinct URL prefix from /import & /import/file below —
# those restore a Serendipid-format /export backup (ImportData/
# _process_import_data), a completely different operation from ingesting a
# fresh Instagram "Download Your Information" export and running it through
# the full analysis pipeline over minutes/hours. Reuses
# scripts/import_saved_instagram.py's parsing/reversal logic directly
# (sibling-module import, same trick import_saved_instagram_by_collection.py
# already uses) rather than re-implementing it here.
# ─────────────────────────────────────────────────────────────────────────

_INSTAGRAM_EXPORT_SCRIPTS_DIR = BACKEND_DIR / "scripts"

sys.path.insert(0, str(_INSTAGRAM_EXPORT_SCRIPTS_DIR))

def get_config_path(filename: str) -> Path:
    """Get path to config directory files."""
    return BACKEND_DIR / "config" / filename
