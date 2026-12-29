"""
Ingestion: analyze, queue, manual upload, rescan and batch checks.

Routes: /analyze, /caption, /cache, /analysis-status, /queue, /queue-status, /batches, /manual-upload, /reanalyze, /rescan
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    ANALYSIS_MODE,
    ANALYSIS_SUBPROCESS_TIMEOUT,
    BACKEND_DIR,
    _active_processes,
    _active_processes_lock,
    _hidden_shortcodes,
    _main_py_cmd,
    _queue_admission_lock,
    _release_slot,
    db,
    logger,
    max_concurrent,
    verify_token,
)
from fastapi import HTTPException, Query, Depends, UploadFile, File, Form
from pydantic import BaseModel
from typing import Optional, List, Dict
import subprocess
import asyncio
import sys
import os
import json
import shutil
from datetime import datetime
import threading
import time
from pathlib import Path
from core.database import get_db
from core.link_checker import validate_link
from core.importance import score_and_stamp_importance
from core.rescan_plan import is_importance_only_gap
from core import sensitive
from core.run_logs import failure_reason, open_analysis_log
import import_saved_instagram as _ig_import
from fastapi import APIRouter

router = APIRouter()


# 202 from /analyze (and /manual-upload) means two completely different
# things — "Instagram blocked the download, a retry is scheduled" and
# "submitted to OpenAI's Batch API, this is working and will land within
# 24h" — and a caller that can't tell them apart reports a perfectly
# successful batch submission as a failure. This header carries the
# distinction; `detail` stays a plain string so no existing consumer (the
# import scripts, the mobile app) sees any change at all.
#
# Values: "retry_scheduled" (main.py exit 2) | "batch_submitted" (exit 3).
ANALYSIS_OUTCOME_HEADER = "X-Serendipid-Outcome"

# Same class of ceiling as ANALYSIS_SUBPROCESS_TIMEOUT above, but for a
# single-shortcode `scripts/rescan_post.py <shortcode>` run (POST
# /reanalyze/bulk's synchronous single-item path — see "Rescan pipeline" in
# backend/CLAUDE.md). Not used for the --batch/background path, which has no
# HTTP caller waiting on it and so has no timeout.
RESCAN_SUBPROCESS_TIMEOUT = int(os.getenv("RESCAN_SUBPROCESS_TIMEOUT", "1200"))

# (The worker thread is started by _start_background_work(), from the
# lifespan handler — see the comment above _run_startup_maintenance().)

# Request/Response models
class AnalyzeRequest(BaseModel):
    url: str
    force: bool = False
    # Explicit intent required to bring a soft-deleted post back. Without
    # this, resubmitting a shortcode that's is_hidden=1 (e.g. an automated
    # import/sync script re-encountering it) is a no-op — see the 410 branch
    # in analyze_content(). Deliberate user actions (sharing a URL again,
    # re-saving from Instagram) should set this to True.
    restore: bool = False
    caption: Optional[str] = None
    hashtags: Optional[List[str]] = None
    # The real date this post was saved to Instagram (NOT its publish date) —
    # looked up by scripts/import_saved_instagram.py from saved_posts.json
    # and threaded through exactly like caption/hashtags above. Ignored by
    # every other client (mobile app, browser extension, direct URL shares),
    # same as caption/hashtags already are. See analyses.date_saved's
    # migration comment in core/database.py for the full story.
    date_saved: Optional[str] = None

    class Config:
        json_schema_extra = {
            "example": {
                "url": "https://www.instagram.com/p/DRWKk5JiL0h/",
                "force": False,
                "restore": False,
                "caption": None,
                "hashtags": None,
                "date_saved": None
            }
        }

class AnalysisResponse(BaseModel):
    success: bool
    cached: bool
    data: Optional[dict] = None
    error: Optional[str] = None
    processing_time: Optional[float] = None


class BulkReanalyzeRequest(BaseModel):
    shortcodes: List[str]


class BulkReanalyzeError(BaseModel):
    shortcode: str
    error: str


class BulkReanalyzeResponse(BaseModel):
    success: bool
    rescored: List[str]  # cheap importance-only rescore, already done synchronously
    queued: List[str]    # full re-analysis, now in processing_queue (async)
    errors: List[BulkReanalyzeError]


@router.get("/caption")
async def get_caption(url: str, token: str = Depends(verify_token)):
    """
    Quick caption fetch - calls caption.py as subprocess
    Simple and works every time
    """
    try:
        logger.info(f"🔍 Quick caption fetch for: {url}")
        
        # Extract shortcode for logging
        validation = validate_link(url)
        shortcode = validation['shortcode']
        
        # Run caption.py as subprocess - simple and reliable
        import subprocess
        import sys
        
        loop = asyncio.get_event_loop()
        
        def run_caption_script():
            # Use the same Python interpreter as the API (with all packages)
            python_exe = sys.executable
            print(f"[API] Using Python: {python_exe}")
            
            result = subprocess.run(
                [python_exe, 'analyzers/caption.py', url],
                capture_output=True,
                text=True,
                encoding='utf-8',
                errors='replace',
                timeout=15,
                cwd=str(BACKEND_DIR)
            )
            print(f"[API] Subprocess stdout: {repr(result.stdout[:200])}")
            print(f"[API] Subprocess stderr: {repr(result.stderr[:200])}")
            print(f"[API] Subprocess returncode: {result.returncode}")
            return result.stdout.strip() if result.stdout else ""
        
        try:
            caption_text = await asyncio.wait_for(
                loop.run_in_executor(None, run_caption_script),
                timeout=20.0
            )
        except asyncio.TimeoutError:
            logger.error(f"❌ [{shortcode}] Caption fetch timed out")
            return {
                "success": True,
                "shortcode": shortcode,
                "username": "",
                "title": "Instagram Post",
                "full_caption": ""
            }
        
        print(f"[API] Final caption_text: {repr(caption_text)}")
        
        # Check if it's an error message
        if caption_text.startswith('❌') or caption_text.startswith('ℹ️'):
            logger.warning(f"⚠️ [{shortcode}] {caption_text}")
            return {
                "success": True,
                "shortcode": shortcode,
                "username": "",
                "title": "Instagram Post",
                "full_caption": ""
            }
        
        # Limit to 100 chars for title
        title = caption_text[:100] if len(caption_text) > 100 else caption_text
        title = title if title else "Instagram Post"
        
        logger.info(f"✅ [{shortcode}] Caption: {title}")
        
        return {
            "success": True,
            "shortcode": shortcode,
            "username": "",
            "title": title,
            "full_caption": caption_text
        }
        
    except Exception as e:
        logger.error(f"❌ Caption fetch failed: {str(e)}", exc_info=True)
        return {
            "success": True,
            "shortcode": "",
            "username": "",
            "title": "Instagram Post",
            "full_caption": "",
            "error": str(e)
        }


async def _run_or_queue_analysis(
    shortcode: str,
    url_str: str,
    content_type: str,
    caption: Optional[str] = None,
    hashtags: Optional[List[str]] = None,
    date_saved: Optional[str] = None,
    *,
    run_inline: bool = True,
    media_folder: Optional[str] = None,
    force: bool = False,
) -> dict:
    """
    Shared by POST /analyze (called after Step 1 there has already handled
    any existing cached row) and POST /reanalyze/bulk's full-reanalysis branch.

    force=True makes main.py skip its own cache short-circuit and re-analyze
    a post that already has a row. Nothing is deleted first: the fresh result
    overwrites the row through save_analysis()'s upsert only once it exists,
    so a failed or blocked re-analysis leaves the original intact. Persisted
    on the queue row like caption/hashtags/date_saved, so a forced request
    that has to wait its turn is still forced when it runs.

    Returns {"status": "queued", "position": N} or {"status": "ran", "data": {...}}.
    The "queued" outcome is deliberately returned, not raised as an
    HTTPException, here — raising it used to put that outcome inside the same
    try/except cleanup block as a real failure, which called
    db.remove_from_queue() on the item that had just been queued a few lines
    earlier, un-queuing it before the background queue_worker() thread (which
    polls every 5s) ever got a chance to process it. Callers decide what to
    do with a "queued" result themselves.

    run_inline=False unconditionally queues even when a processing slot is
    free, so a bulk caller's HTTP response never blocks on one item's
    multi-minute subprocess.

    media_folder (POST /manual-upload) points main.py at already-obtained
    media instead of letting it download from Instagram. It is persisted on
    the queue row like caption/hashtags/date_saved, so an upload arriving
    while something else is analyzing (max_concurrent is 1, and a bulk
    import keeps that slot busy for hours) waits its turn and still gets
    analyzed from the uploaded file rather than silently reverting to the
    download attempt that already failed.
    """
    db = get_db()

    with _queue_admission_lock:
        processing_items = db.get_processing()
        if shortcode in processing_items:
            logger.warning(f"⏳ [{shortcode}] Already being processed. Please wait...")
            raise HTTPException(
                status_code=409,
                detail="This URL is already being analyzed. Please wait and try again in a moment."
            )

        # status='batch' means main.py already did the download and the
        # expensive local work, and the AI calls are in flight in an OpenAI
        # Batch API job (ANALYSIS_MODE=batch), tracked in batch_jobs and
        # finished later by core/batch_processor.check_and_advance_batches().
        #
        # Nothing below would notice: mark_processing() would overwrite the
        # 'batch' status a few lines down and main.py would re-download and
        # re-analyze the whole reel from scratch — paying for the work twice
        # and orphaning the batch_jobs row, whose eventual completion then
        # overwrites the fresh result. The row is only removed once the batch
        # finalizes, so a plain "already in flight" refusal is correct and
        # self-clearing.
        if db.get_queue_status(shortcode) == "batch":
            logger.warning(f"📦 [{shortcode}] Already submitted to an AI batch — refusing to duplicate.")
            raise HTTPException(
                status_code=409,
                detail="This post's analysis is already in flight in an OpenAI batch and will "
                       "finish on its own (up to 24h). Re-analyzing now would duplicate the work. "
                       "Use POST /batches/check to advance it, or DELETE /queue/{shortcode} first "
                       "if you really want to start over."
            )

        queue_items = db.get_queue()
        for item in queue_items:
            if item['shortcode'] == shortcode:
                logger.info(f"🔄 [{shortcode}] Duplicate found in queue - removing old entry and processing fresh request")
                db.remove_from_queue(shortcode)
                break

        queue_items = db.get_queue()
        slot_free = len(processing_items) < max_concurrent
        if not run_inline or not slot_free:
            logger.warning(f"🚦 [{shortcode}] Server busy or queuing requested — adding to queue...")
            queue_position = db.add_to_queue(shortcode, url_str, caption, hashtags, date_saved,
                                             media_folder, force=force)
            if queue_position > 0:
                logger.info(f"📝 [{shortcode}] ✅ Added to queue at position {queue_position}")
                logger.info(f"📊 Queue status: {len(queue_items) + 1} waiting | {len(processing_items)} analyzing")
                return {"status": "queued", "position": queue_position}
            raise HTTPException(status_code=500, detail="Failed to add to queue. Please try again.")

        # Step 4: Start processing
        if len(queue_items) > 0:
            logger.info(f"📊 Queue status: {len(queue_items)} waiting | Starting: {shortcode}")
        logger.info(f"🚀 [{shortcode}] Starting analysis...")
        # Seed the row with the per-item context too: if main.py schedules a
        # retry (exit 2) this row becomes the retry, and the drain re-queues
        # from it — without these the retried post would lose its real save
        # date and source caption.
        db.mark_processing(shortcode, url_str, content_type, caption=caption,
                           hashtags=hashtags, date_saved=date_saved,
                           media_folder=media_folder, force=force)

    # Run main.py as subprocess — executed in a thread pool so the asyncio
    # event loop stays free to serve /ping and other requests during analysis.
    logger.info(f"📊 [{shortcode}] Phase 1: Downloading content...")

    def _run_subprocess() -> tuple:
        cmd = _main_py_cmd(url_str, caption, hashtags, date_saved, media_folder, force)
        # stderr is merged into stdout: read separately it was only drained
        # after exit, so a chatty stderr could fill its pipe and hang main.py.
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding='utf-8',
            env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
            cwd=str(BACKEND_DIR),
            bufsize=1
        )
        with _active_processes_lock:
            _active_processes[shortcode] = proc
        run_log = open_analysis_log(shortcode)
        lines = []
        for line in proc.stdout:
            lines.append(line)
            if run_log:
                run_log.write(line)
            lc = line.strip()
            if "Step 4: Visual Analysis" in lc:
                logger.info(f"🎬 [{shortcode}] Phase 2: Visual analysis (AI processing)...")
            elif "Step 5: Audio Transcription" in lc or "Phase 2: Audio" in lc:
                logger.info(f"🎙️ [{shortcode}] Phase 3: Audio transcription (Whisper)...")
            elif "Phase 3: Light Tasks" in lc:
                logger.info(f"⚡ [{shortcode}] Phase 4: Music ID + Text (parallel)...")
            elif "GENERATING COMPREHENSIVE SUMMARY" in lc:
                logger.info(f"🧠 [{shortcode}] Phase 5: Generating AI summary...")
            elif "Saving to Database" in lc:
                logger.info(f"💾 [{shortcode}] Phase 6: Saving to database...")
            elif "Cleaned up temp folder" in lc:
                logger.info(f"🗑️ [{shortcode}] Phase 7: Cleanup complete")
        proc.wait()
        if run_log:
            run_log.close()
        with _active_processes_lock:
            _active_processes.pop(shortcode, None)
        return proc.returncode, ''.join(lines)

    try:
        returncode, stdout = await asyncio.wait_for(
            asyncio.to_thread(_run_subprocess),
            timeout=ANALYSIS_SUBPROCESS_TIMEOUT
        )

        if returncode in (2, 3):
            # Normally a no-op: main.py already moved the row on.
            _release_slot(shortcode, retry=(url_str, content_type))

        if returncode == 2:
            # main.py detected quota exhaustion (Instagram block or AI) and queued item for retry.
            # NOTE: Do NOT remove from queue here — main.py already called
            # queue_for_retry() which set status='retry'. Removing would lose it.
            logger.info(f"⏰ [{shortcode}] Could not finish now (Instagram blocked the download, an AI quota ran out, or there is no internet connection). Your request has been queued for automatic retry.")
            raise HTTPException(
                status_code=202,
                detail="Could not finish now (Instagram blocked the download, an AI quota ran out, or there is no internet connection). Your request has been queued for automatic retry.",
                headers={ANALYSIS_OUTCOME_HEADER: "retry_scheduled"},
            )

        if returncode == 3:
            # main.py submitted this item to OpenAI's Batch API (ANALYSIS_MODE=batch).
            # NOTE: Do NOT remove from queue here — main.py already called
            # db.enqueue_batch_job() which set status='batch'. It's finished
            # later by core/batch_processor.check_and_advance_batches().
            logger.info(f"📦 [{shortcode}] Submitted for batch processing (lower cost, may take up to 24h).")
            raise HTTPException(
                status_code=202,
                detail="Submitted for batch processing (lower cost, may take up to 24h). Check back later or trigger a manual batch check.",
                headers={ANALYSIS_OUTCOME_HEADER: "batch_submitted"},
            )

        if returncode != 0:
            # Extract last meaningful error line from stdout for the error message
            error_detail = failure_reason(stdout)
            logger.error(f"❌ [{shortcode}] Analysis failed: {error_detail}")
            logger.debug(f"[{shortcode}] stdout tail:\n{stdout[-800:]}")
            raise HTTPException(
                status_code=400,
                detail=error_detail
            )

        logger.info(f"✅ [{shortcode}] Analysis complete! Fetching from database...")

        # Get result from database — retry up to 4 times in case the SQLite write
        # hasn't flushed yet (race condition between subprocess write and our read).
        analysis = None
        for _attempt in range(4):
            analysis = db.check_cache(shortcode)
            if analysis:
                if _attempt > 0:
                    logger.info(f"🔄 [{shortcode}] Found in database on retry {_attempt}")
                break
            if _attempt < 3:
                logger.warning(f"⏳ [{shortcode}] Not in DB yet (attempt {_attempt+1}/4), retrying in 1s…")
                await asyncio.sleep(1)

        if not analysis:
            logger.error(f"❌ [{shortcode}] Not found in database after 4 attempts!")
            raise HTTPException(
                status_code=500,
                detail="Analysis completed but result not found in database"
            )

        # Filter response
        filtered_data = {
            'url': analysis.get('url', ''),
            'username': analysis.get('username', ''),
            'content_type': analysis.get('content_type', content_type),
            'thumbnail': analysis.get('thumbnail', ''),
            'title': analysis.get('title', ''),
            'summary': analysis.get('summary', ''),
            'tags': analysis.get('tags', []),
            'music': analysis.get('music', ''),
            'category': analysis.get('category', ''),
            'needs_review': analysis.get('needs_review', False)
        }

        _release_slot(shortcode)
        logger.info(f"🔓 [{shortcode}] Released from processing queue")

        return {"status": "ran", "data": filtered_data}

    except asyncio.TimeoutError:
        logger.error(f"❌ [{shortcode}] Analysis reached {ANALYSIS_SUBPROCESS_TIMEOUT}s timeout. Forcing termination.")
        with _active_processes_lock:
            proc = _active_processes.pop(shortcode, None)
        if proc:
            try:
                proc.kill()
                proc.wait()
            except Exception:
                pass
        _release_slot(shortcode)
        raise HTTPException(
            status_code=504,
            detail=f"Analysis timed out. The process took longer than the allowed maximum ({ANALYSIS_SUBPROCESS_TIMEOUT}s)."
        )
    except HTTPException as he:
        # Don't remove from queue for 202 (retry-queued) — the item was
        # intentionally kept in the retry queue by main.py.
        if he.status_code != 202:
            _release_slot(shortcode)
        raise
    except subprocess.SubprocessError as e:
        logger.error(f"❌ [{shortcode}] Subprocess error: {str(e)}")
        _release_slot(shortcode)
        raise HTTPException(status_code=500, detail=f"Processing error: {str(e)}")
    except Exception as e:
        logger.error(f"❌ [{shortcode}] Unexpected error: {str(e)}")
        _release_slot(shortcode)
        raise HTTPException(status_code=500, detail=f"Server error: {str(e)}")


@router.post("/analyze", response_model=AnalysisResponse)
async def analyze_instagram(request: AnalyzeRequest, token: str = Depends(verify_token)):
    """
    Analyze content from URL (Instagram, YouTube, or web page)

    - Checks cache first for instant retrieval
    - If not cached, adds to processing queue
    - Handles multiple concurrent requests with queuing
    - Returns comprehensive summary with title, tags, music, category
    """
    start_time = datetime.now()

    # Detect content type and extract primary key
    try:
        url_str = str(request.url)
        validation = validate_link(url_str)
        if not validation['valid']:
            raise ValueError(validation['error'])
        shortcode    = validation['shortcode']
        content_type = validation['content_type']
        # Use the normalised URL (e.g. canonical YouTube URL)
        url_str = validation['url']
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid URL: {str(e)}")
    
    logger.info(f"📥 New request: {shortcode}")
    
    # Initialize database connection
    db = get_db()
    
    try:
        # Step 1: Check database cache first
        logger.info(f"🔍 [{shortcode}] Checking database cache...")
        cached_result = db.check_cache(shortcode)
        
        if cached_result:
            # Force re-analyze: keep the existing row and let the fresh
            # analysis overwrite it through save_analysis()'s upsert once it
            # succeeds. (This used to hard-delete the row up front, so a
            # blocked download or failed analysis lost the post entirely,
            # and even a success dropped its ratings, save date and boards'
            # view of it.) A soft-deleted post is restored here — forcing a
            # re-analysis is explicit intent to have it back.
            if request.force:
                logger.info(f"🔄 [{shortcode}] Force re-analyze requested — existing row kept until the new analysis is saved")
                if cached_result.get('is_hidden') == 1:
                    db.restore_post(shortcode)
                cached_result = None  # fall through to fresh analysis
            # Soft-deleted posts stay deleted on a bare resubmission — restoring
            # requires explicit intent (request.restore=True) so an automated
            # import/sync script re-encountering the same URL can't silently
            # undo a user's delete. See restore_post() in database.py.
            elif cached_result.get('is_hidden') == 1:
                if request.restore:
                    db.restore_post(shortcode)
                    cached_result['is_hidden'] = 0
                    logger.info(f"♻️ [{shortcode}] Restored from soft-delete (restore=true). Returning cached data.")
                else:
                    logger.info(f"🚫 [{shortcode}] Post is soft-deleted — resubmission ignored (pass restore=true to bring it back)")
                    raise HTTPException(
                        status_code=410,
                        detail=f"Post {shortcode} was deleted. Resubmit with restore=true to restore it, or force=true to re-analyze from scratch."
                    )
            else:
                logger.info(f"⚡ [{shortcode}] Found in cache! Returning instantly.")

        if cached_result and not db.is_post_visible(shortcode):
            # Sensitive-folder post while --show-sensitive is off: acknowledge
            # it's already saved, but don't send its content.
            cached_result = {'url': cached_result.get('url', ''), 'content_type': cached_result.get('content_type', content_type)}

        if cached_result:
            # Filter response
            filtered_data = {
                'url': cached_result.get('url', ''),
                'username': cached_result.get('username', ''),
                'content_type': cached_result.get('content_type', content_type),
                'thumbnail': cached_result.get('thumbnail', ''),
                'title': cached_result.get('title', ''),
                'summary': cached_result.get('summary', ''),
                'tags': cached_result.get('tags', []),
                'music': cached_result.get('music', ''),
                'category': cached_result.get('category', ''),
                'needs_review': cached_result.get('needs_review', False)
            }
            
            processing_time = (datetime.now() - start_time).total_seconds()
            logger.info(f"✅ [{shortcode}] Response sent ({processing_time:.2f}s)")
            
            return AnalysisResponse(
                success=True,
                cached=True,
                data=filtered_data,
                processing_time=processing_time
            )
        
        # Step 2: Not in cache — run inline if a slot is free, otherwise
        # queue automatically (the background queue_worker picks it up).
        logger.info(f"💾 [{shortcode}] Not in cache")

        outcome = await _run_or_queue_analysis(
            shortcode, url_str, content_type, request.caption, request.hashtags, request.date_saved,
            run_inline=True, force=request.force
        )
        if outcome["status"] == "queued":
            raise HTTPException(
                status_code=503,
                detail=f"Server busy analyzing 1 post. Your request is queued (position: {outcome['position']}). It will be processed automatically. Check back in a few minutes."
            )

        processing_time = (datetime.now() - start_time).total_seconds()
        logger.info(f"✅ [{shortcode}] Response sent ({processing_time:.2f}s total)")

        return AnalysisResponse(
            success=True,
            cached=False,
            data=outcome["data"],
            processing_time=processing_time
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ [{shortcode}] Unexpected error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Server error: {str(e)}")


def _run_rescan_subprocess(args: list, timeout: int = None) -> tuple:
    """Run scripts/rescan_post.py with the given argv (after the script
    path), streaming its stdout live to the logger line-by-line as it runs
    (rather than only reporting the full output after the fact — that was
    the entire reason a 100+-reel rescan looked totally silent in the
    console for its whole duration), and return (returncode, stdout, stderr).
    Blocking — callers on the single-item sync path use asyncio.to_thread()
    with `timeout` set; the --batch background path (no HTTP caller waiting)
    calls this directly with timeout=None from inside its own daemon thread.

    PYTHONUNBUFFERED=1 is required here: without it, a child Python process
    whose stdout is a pipe (not a TTY) block-buffers, so rescan_post.py's
    own print() progress lines wouldn't actually reach this pipe until the
    buffer filled or the process exited — defeating the whole point of
    streaming.
    """
    cmd = [sys.executable, "scripts/rescan_post.py"] + args
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
        cwd=str(BACKEND_DIR),
        bufsize=1,
    )
    lines = []
    start = time.monotonic()
    try:
        for line in proc.stdout:
            lines.append(line)
            stripped = line.rstrip()
            if stripped:
                logger.info(f"[rescan] {stripped}")
            if timeout is not None and (time.monotonic() - start) > timeout:
                proc.kill()
                proc.wait()
                return None, "".join(lines), f"rescan_post.py timed out after {timeout}s"
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        return None, "".join(lines), f"rescan_post.py timed out after {timeout}s"
    return proc.returncode, "".join(lines), proc.stderr.read()


def _spawn_rescan_batch_background(shortcodes: list):
    """Fire-and-forget scripts/rescan_post.py --batch <shortcodes> — used by
    the multi-shortcode branch below so the HTTP response never blocks on a
    whole version cohort's worth of work."""
    def _run():
        try:
            returncode, stdout, stderr = _run_rescan_subprocess(["--batch", ",".join(shortcodes)])
            if returncode != 0:
                logger.error(f"❌ [rescan-batch] --batch subprocess exited {returncode}: "
                             f"{(stderr or stdout or '')[-500:]}")
        except Exception as e:
            logger.error(f"❌ [rescan-batch] --batch subprocess crashed: {e}")
        finally:
            # Safety net: scripts/rescan_post.py --batch removes each
            # shortcode from processing_queue as it finishes one, but if the
            # subprocess dies before reaching one, don't leave it stuck at
            # status='processing' forever.
            db = get_db()
            still_processing = set(db.get_processing())  # already a list of shortcodes, not rows
            for sc in shortcodes:
                if sc in still_processing:
                    _release_slot(sc)

    threading.Thread(target=_run, daemon=True).start()


@router.post("/reanalyze/bulk", response_model=BulkReanalyzeResponse)
async def reanalyze_bulk(request: BulkReanalyzeRequest, token: str = Depends(verify_token)):
    """
    Rescan one or many posts — the version-gap-aware, non-destructive rescan
    pipeline (see "Rescan pipeline" in backend/CLAUDE.md and
    scripts/rescan_post.py). Deliberately separate from first-time analysis:
    never touches main.py or core/batch_processor.py, and never deletes a
    row before a replacement is ready — every write goes through
    db.save_analysis()'s existing upsert, so a rescan that fails partway
    (Instagram content genuinely gone, an expired OpenAI batch request)
    always leaves the original row exactly as it was.

    For each shortcode:
    - Not found -> `errors`.
    - Stamped exactly version 7 with a transcript short enough to have
      missed the version-9 fix (core.rescan_plan.is_importance_only_gap —
      the only gap to current is then the importance-scoring rubric fix)
      -> cheap, synchronous,
      no-redownload fix via core.importance.score_and_stamp_importance ->
      `rescored`.
    - A single non-cheap shortcode -> spawn `scripts/rescan_post.py
      <shortcode>` and AWAIT it (bounded by RESCAN_SUBPROCESS_TIMEOUT) —
      individual rescans are always synchronous, so the caller gets an
      immediate result -> `rescored` on success, `errors` on failure/timeout
      (the row is never touched on a failure path, so there's nothing to
      clean up).
    - Multiple non-cheap shortcodes -> marked `processing` (the existing
      generic queue primitive, for GET /queue-status visibility) and handed
      to `scripts/rescan_post.py --batch <shortcodes>` as a background,
      un-awaited subprocess -> `queued`. Progress is polled via
      GET /queue-status (`currently_processing` while local analyzer steps
      run, then `rescan_batch_pending` once submitted to OpenAI under
      ANALYSIS_MODE=batch).
    """
    db = get_db()
    rescored: List[str] = []
    queued: List[str] = []
    errors: List[BulkReanalyzeError] = []

    cheap, full = [], []
    for shortcode in request.shortcodes:
        row = db.check_cache(shortcode)
        if not row:
            errors.append(BulkReanalyzeError(shortcode=shortcode, error="Post not found"))
            continue
        if is_importance_only_gap(row):
            cheap.append((shortcode, row))
        else:
            full.append(shortcode)

    for shortcode, row in cheap:
        importance = score_and_stamp_importance(
            db, shortcode, row.get("title"), row.get("summary"),
            row.get("tags"), row.get("category"), row.get("username"),
        )
        if importance is None:
            errors.append(BulkReanalyzeError(
                shortcode=shortcode, error="No parseable importance score returned"
            ))
        else:
            rescored.append(shortcode)

    if len(full) == 1:
        shortcode = full[0]
        returncode, stdout, stderr = await asyncio.to_thread(
            _run_rescan_subprocess, [shortcode], RESCAN_SUBPROCESS_TIMEOUT
        )
        if returncode == 0:
            rescored.append(shortcode)
        elif returncode == 2:
            errors.append(BulkReanalyzeError(
                shortcode=shortcode,
                error="Rate-limited by Instagram — automatically queued for retry in 24h; existing data untouched",
            ))
        else:
            tail = (stderr or stdout or "").strip()[-300:]
            reason = f"timed out after {RESCAN_SUBPROCESS_TIMEOUT}s" if returncode is None else f"failed ({tail})"
            errors.append(BulkReanalyzeError(
                shortcode=shortcode, error=f"Rescan {reason}; existing data untouched",
            ))
    elif full:
        for shortcode in full:
            row = db.check_cache(shortcode)
            db.mark_processing(shortcode, row.get("url"), row.get("content_type", "instagram"))
        _spawn_rescan_batch_background(full)
        queued.extend(full)

    return BulkReanalyzeResponse(success=True, rescored=rescored, queued=queued, errors=errors)


@router.get("/cache/{shortcode}")
async def check_cache(shortcode: str, token: str = Depends(verify_token)):
    """
    Check if Instagram post is already analyzed and cached
    
    - Returns cached analysis if available
    - Returns 404 if not found
    - Requires API authentication
    """
    db = get_db()
    result = db.check_cache(shortcode)
    
    if not result or not db.is_post_visible(shortcode):
        raise HTTPException(status_code=404, detail="Not found in cache")
    
    # Filter response to only include essential fields
    filtered_data = {
        'url': result.get('url', ''),
        'username': result.get('username', ''),
        'title': result.get('title', ''),
        'summary': result.get('summary', ''),
        'tags': result.get('tags', []),
        'music': result.get('music', ''),
        'category': result.get('category', ''),
        'needs_review': result.get('needs_review', False)
    }
    
    return {
        "success": True,
        "cached": True,
        "data": filtered_data
    }
    


@router.get("/analysis-status/{shortcode}")
async def analysis_status(shortcode: str, token: str = Depends(verify_token)):
    """
    Check if a post has been analyzed yet.
    Returns status: 'complete', 'processing', 'queued', or 'not_found'.
    Used by the app to poll for completion after sharing a URL.
    """
    try:
        db = get_db()

        # Check if fully analyzed
        cached = db.check_cache(shortcode)
        if cached and not db.is_post_visible(shortcode):
            return {"status": "complete", "shortcode": shortcode}
        if cached:
            return {
                "status": "complete",
                "shortcode": shortcode,
                "title": cached.get('title', ''),
                "category": cached.get('category', ''),
                "data": {
                    'title': cached.get('title', ''),
                    'summary': cached.get('summary', ''),
                    'tags': cached.get('tags', []),
                    'category': cached.get('category', ''),
                    'content_type': cached.get('content_type', ''),
                    'thumbnail': cached.get('thumbnail', ''),
                }
            }

        # Check if currently processing
        processing = db.get_processing()
        if shortcode in processing:
            return {"status": "processing", "shortcode": shortcode}

        # Check if in queue
        queue = db.get_queue()
        for i, item in enumerate(queue):
            if item['shortcode'] == shortcode:
                return {"status": "queued", "shortcode": shortcode, "position": i + 1}

        return {"status": "not_found", "shortcode": shortcode}

    except Exception as e:
        logger.error(f"Error checking analysis status for {shortcode}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/queue-status")
async def queue_status(token: str = Depends(verify_token)):
    """Get current queue and processing status"""
    try:
        db = get_db()
        processing = db.get_processing()
        queue = db.get_queue()

        retry_queue = db.get_retry_queue()
        batch_jobs = db.get_batch_jobs()
        rescan_batch_jobs = db.get_rescan_batch_jobs()
        return {
            "currently_processing": processing,
            "processing_count": len(processing),
            "queue": queue,
            "queue_count": len(queue),
            "retry_queue": retry_queue,
            "retry_count": len(retry_queue),
            "batch_pending": batch_jobs,
            "batch_count": len(batch_jobs),
            # In-flight rescan-pipeline batch jobs (core/rescan_batch_processor.py)
            # — a separate surface from batch_pending above, since a rescan
            # target is never in processing_queue once it reaches this state
            # (see enqueue_rescan_batch_job's comment in core/database.py).
            "rescan_batch_pending": rescan_batch_jobs,
            "rescan_batch_count": len(rescan_batch_jobs),
            "analysis_mode": ANALYSIS_MODE,
            "max_concurrent": max_concurrent,
            "available_slots": max(0, max_concurrent - len(processing))
        }
    except Exception as e:
        logger.error(f"Error getting queue status: {e}")
        return {
            "error": str(e),
            "timestamp": datetime.now().isoformat()
        }


@router.post("/batches/check")
async def check_batches(token: str = Depends(verify_token)):
    """
    Manually trigger a check of in-flight OpenAI Batch API jobs
    (ANALYSIS_MODE=batch): advances completed summary batches to importance+
    embedding batches, and finalizes items whose scoring batches are done
    into the `analyses` table. This is the only way (besides the automatic
    startup check) that batch-pending items make progress — there is no
    periodic polling. Called by the "Check batches" button in serendipid-web.
    """
    try:
        from core.batch_processor import check_and_advance_batches
        result = await asyncio.to_thread(check_and_advance_batches)
        return {"success": True, "analysis_mode": ANALYSIS_MODE, **result}
    except Exception as e:
        logger.error(f"Batch check failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/rescan/batches/check")
async def check_rescan_batches(token: str = Depends(verify_token)):
    """
    Same idea as POST /batches/check, but for the separate rescan pipeline's
    OpenAI Batch API jobs (core/rescan_batch_processor.py) — see "Rescan
    pipeline" in backend/CLAUDE.md. Distinct route/function/table from
    POST /batches/check on purpose; the two pipelines don't share state.
    """
    try:
        from core.rescan_batch_processor import check_and_advance_rescan_batches
        result = await asyncio.to_thread(check_and_advance_rescan_batches)
        return {"success": True, "analysis_mode": ANALYSIS_MODE, **result}
    except Exception as e:
        logger.error(f"Rescan batch check failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/queue/retry")
async def get_retry_queue(token: str = Depends(verify_token)):
    """Show all items currently scheduled for automatic retry"""
    try:
        items = db.get_retry_queue()
        return {
            "retry_queue": items,
            "count": len(items)
        }
    except Exception as e:
        logger.error(f"Error fetching retry queue: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/queue/retry/flush")
async def flush_retry_queue(
    force: bool = Query(
        False,
        description="Also promote items whose retry_after is still in the future, "
                    "ignoring the scheduled wait entirely.",
    ),
    token: str = Depends(verify_token),
):
    """
    Promote retry-queued items back into the active queue right now.

    By default this only takes items whose `retry_after` has already passed —
    the same set queue_worker()'s periodic drain would pick up on its own, so
    calling it just makes that happen sooner.

    `force=true` ignores `retry_after` and promotes every status='retry' row.
    That's the "don't wait 24 hours" button. Worth knowing before using it:
    nearly all of these are waiting because Instagram rate-limited the
    download, and that block is time-based — flushing them early mostly
    re-attempts requests that will fail again and be re-queued, and hammering
    a live block can extend it. It costs nothing but time (a failed download
    never reaches the AI providers), and max_concurrent is 1, so a large
    flush drains one reel at a time rather than in a burst.
    """
    try:
        db = get_db()
        items = db.get_retry_queue() if force else db.get_retry_ready()
        for item in items:
            db.add_to_queue(item['shortcode'], item['url'])
            logger.info(f"🔄 Flushed retry item: {item['shortcode']} ({item['reason']})")
        if force:
            logger.warning(f"⏩ Force-flushed {len(items)} retry item(s), ignoring their scheduled wait")
        return {
            "flushed": len(items),
            "forced": force,
            "items": [i['shortcode'] for i in items]
        }
    except Exception as e:
        logger.error(f"Error flushing retry queue: {e}")
        raise HTTPException(status_code=500, detail=str(e))
@router.delete("/queue/{shortcode}")
async def delete_queue_item(shortcode: str, token: str = Depends(verify_token)):
    """Remove an item from the processing or retry queue"""
    if not _release_slot(shortcode):
        raise HTTPException(status_code=500, detail="Could not remove it from the queue. Please try again.")
    return {"success": True, "message": f"Removed {shortcode} from queue"}


# ─────────────────────────────────────────────────────────────────
# Stuck-reel triage + manual media upload
#
# A reel can stop making progress in two different places, and neither one
# is visible from /queue-status alone:
#
#   1. processing_queue — queued / processing / retry / batch. Still being
#      worked on (a status='retry' row is retried automatically after
#      retry_after), so: pending.
#   2. scripts/import_state.json — the bulk importer's resumable state. A
#      hard analysis failure is *deleted* from processing_queue by
#      _run_or_queue_analysis's cleanup, so the DB keeps no record of it at
#      all; the only trace is this file's per-URL entry. Its
#      "permanently_skipped" status (max_attempts exhausted, or an HTTP 410)
#      is the one that means nothing will ever retry this again.
#
# GET /queue/attention reconciles both against the `analyses` table so
# "still stuck" is distinguishable from "the state file just hasn't caught
# up yet", and POST /manual-upload is the way out for the abandoned ones:
# hand over the video yourself and analyze that instead of re-attempting a
# download Instagram keeps refusing.
#
# Deliberately read-only with respect to import_state.json — a bulk import
# job may be running and writing that file right now, and the backend
# racing it over the same non-atomic state would lose entries. A manual
# upload lands in `analyses` instead, and the importer's next run sees a
# cache hit and marks it success on its own.
# ─────────────────────────────────────────────────────────────────

def _import_state_file() -> Path:
    """Path of the bulk importer's resumable state file.

    Read from the import script itself rather than rebuilt here, so this and
    the scripts can never disagree about which file is authoritative. A
    function, not a module constant, because `_ig_import` is imported much
    further down this file (next to the /instagram-export routes it mainly
    serves) — resolving it at call time avoids a load-order dependency.
    """
    return Path(_ig_import.DEFAULT_STATE_FILE)


def _read_import_state() -> dict:
    """Read the bulk importer's resumable state file, tolerating absence.

    save_state() writes via os.replace(), so a read is always of a complete
    file even while an import job is running — but the file may legitimately
    not exist yet (no import has ever been run), which is not an error.
    """
    try:
        state_file = _import_state_file()
        if not state_file.exists():
            return {}
        return json.loads(state_file.read_text(encoding="utf-8"))
    except Exception as e:
        logger.warning(f"Could not read import state file: {e}")
        return {}


def _instagram_url_for(shortcode: str) -> str:
    """Best-effort canonical reel URL for a shortcode with no recorded URL."""
    return f"https://www.instagram.com/reel/{shortcode}/"


@router.get("/queue/attention")
async def queue_attention(
    include_analyzed: bool = Query(
        False,
        description="Include items whose shortcode already has a row in `analyses` "
                    "(the state file lags reality until the importer next runs).",
    ),
    include_deleted: bool = Query(
        False, description="Include items the user has since deleted."
    ),
    token: str = Depends(verify_token),
):
    """
    Every reel that is either still pending or abandoned, in one list.

    Returns two buckets:
      - `pending`   — will still be attempted (live queue row, or a state
                      file entry the importer hasn't reached yet).
      - `abandoned` — nothing will retry this: the importer gave up on it
                      (max attempts, or the post is gone). These are the
                      ones POST /manual-upload exists for.
    """
    try:
        db = get_db()
        analyzed = db.get_analyzed_shortcodes()
        deleted = db.get_deleted_shortcodes()

        items: Dict[str, dict] = {}

        # ── 1. Live queue rows ───────────────────────────────────────────
        for row in db.get_queue_overview():
            shortcode = row.get("shortcode")
            if not shortcode:
                continue
            items[shortcode] = {
                "shortcode": shortcode,
                "url": row.get("url") or _instagram_url_for(shortcode),
                "bucket": "pending",
                "state": row.get("status") or "queued",
                "source": "queue",
                "content_type": row.get("content_type") or "instagram",
                "reason": row.get("reason"),
                "last_error": None,
                "attempts": row.get("attempts") or 0,
                "retry_after": row.get("retry_after"),
                "position": row.get("position"),
                "folders": [],
                "last_updated": row.get("updated_at") or row.get("added_at"),
            }

        # ── 2. Importer state file ───────────────────────────────────────
        for url, entry in (_read_import_state().get("posts") or {}).items():
            if not isinstance(entry, dict):
                continue
            status = entry.get("status")
            if status == "success":
                continue
            shortcode = entry.get("shortcode") or _ig_import.shortcode_for(url)
            if not shortcode:
                continue

            existing = items.get(shortcode)
            if existing:
                # A live queue row is the more current truth about *state*;
                # the state file still carries context the queue never had
                # (which Instagram folders it came from, the last error text
                # the importer actually saw).
                existing["folders"] = entry.get("folders") or []
                existing["last_error"] = entry.get("last_error")
                existing["attempts"] = max(
                    existing["attempts"], entry.get("attempts") or 0
                )
                continue

            abandoned = status == "permanently_skipped"
            items[shortcode] = {
                "shortcode": shortcode,
                "url": url,
                "bucket": "abandoned" if abandoned else "pending",
                "state": "abandoned" if abandoned else "import_pending",
                "source": "import_state",
                "content_type": "instagram",
                "reason": None,
                "last_error": entry.get("last_error"),
                "attempts": entry.get("attempts") or 0,
                "retry_after": None,
                "position": None,
                "folders": entry.get("folders") or [],
                "last_updated": entry.get("last_updated"),
            }

        # ── 3. Reconcile against reality ─────────────────────────────────
        pending, abandoned_items = [], []
        hidden_analyzed = hidden_deleted = 0
        hidden_sensitive = _hidden_shortcodes(db)
        for item in items.values():
            # Sensitive-folder reels stay out of this list too unless
            # --show-sensitive (core/sensitive.py) — by folder for ones not
            # analyzed yet, by shortcode for ones already filed.
            if not sensitive.show_sensitive() and (
                item["shortcode"] in hidden_sensitive
                or any(sensitive.is_sensitive_collection_name(f) for f in item.get("folders") or [])
            ):
                continue
            item["folders"] = [f for f in item.get("folders") or [] if not sensitive.is_excluded_folder(f)]
            item["analyzed"] = item["shortcode"] in analyzed
            item["deleted"] = item["shortcode"] in deleted
            if item["deleted"] and not include_deleted:
                hidden_deleted += 1
                continue
            if item["analyzed"] and not include_analyzed:
                hidden_analyzed += 1
                continue
            (abandoned_items if item["bucket"] == "abandoned" else pending).append(item)

        def _sort_key(i: dict):
            return (i.get("last_updated") or "", i["shortcode"])

        pending.sort(key=_sort_key, reverse=True)
        abandoned_items.sort(key=_sort_key, reverse=True)

        return {
            "success": True,
            "pending": pending,
            "pending_count": len(pending),
            "abandoned": abandoned_items,
            "abandoned_count": len(abandoned_items),
            "hidden_analyzed": hidden_analyzed,
            "hidden_deleted": hidden_deleted,
            "state_file": str(_import_state_file()),
            "state_file_present": _import_state_file().exists(),
        }
    except Exception as e:
        logger.error(f"Error building attention queue: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/manual-upload")
async def manual_upload(
    url: str = Form(..., description="The original Instagram post/reel URL."),
    file: UploadFile = File(..., description="The video or image, obtained by hand."),
    caption: str = Form("", description="Optional caption text to analyze alongside the media."),
    username: str = Form("", description="Optional author handle, stored on the post."),
    token: str = Depends(verify_token),
):
    """
    Analyze a reel from a manually supplied file instead of downloading it.

    For posts Instagram will not serve this backend (rate limited, login
    walled, or removed) but that the user can still get some other way. The
    upload is normalized into a folder shaped exactly like a download
    (core/manual_media.py) and handed to the normal pipeline via `main.py
    --media-folder`, so the resulting post is indistinguishable from any
    other — same analyzers, same media/<shortcode>/ storage, same row.
    """
    validation = validate_link(url)
    if not validation.get("valid"):
        raise HTTPException(
            status_code=400,
            detail=validation.get("error") or "That doesn't look like a valid link.",
        )
    if validation.get("content_type") != "instagram":
        raise HTTPException(
            status_code=400,
            detail="Manual upload is for Instagram posts only — YouTube and web "
                   "pages are analyzed from their URL and never need a media file.",
        )

    shortcode = validation["shortcode"]
    url_str = validation["url"]

    try:
        data = await file.read()
    finally:
        await file.close()

    from core.manual_media import ManualMediaError, prepare_manual_media_folder

    try:
        folder = await asyncio.to_thread(
            prepare_manual_media_folder,
            shortcode, url_str, file.filename or "", data, caption, username,
        )
    except ManualMediaError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"❌ [{shortcode}] Could not prepare manual media: {e}")
        raise HTTPException(status_code=500, detail=f"Could not prepare the uploaded file: {e}")

    logger.info(f"📤 [{shortcode}] Manual media upload — analyzing from {folder}")

    # Re-analyze even if a row already exists: someone uploading media by
    # hand is explicitly replacing whatever is there (typically nothing, or
    # a stub from a failed run). save_analysis() upserts.
    # "queued" is the one outcome where the uploaded file is still needed —
    # it stays on disk with processing_queue.media_folder pointing at this
    # exact path, so queue_worker can use it instead of re-downloading.
    # Every other outcome means main.py is done with the folder: it either
    # relocated the media into media/<shortcode>/ (success, and both 202
    # paths — batch-submitted and retry-scheduled — relocate before exiting),
    # or it short-circuited on its own cache check and never touched it
    # (uploading a post that turns out to be already analyzed), which would
    # otherwise orphan a full copy of the video in temp/ forever.
    try:
        result = await _run_or_queue_analysis(
            shortcode, url_str, "instagram",
            caption=caption or None,
            media_folder=str(folder),
        )
    except HTTPException:
        shutil.rmtree(folder, ignore_errors=True)
        raise

    if result.get("status") != "queued":
        shutil.rmtree(folder, ignore_errors=True)

    return {"success": True, "shortcode": shortcode, **result}
