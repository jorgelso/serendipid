"""
Eloquence scoring, approval and overrides.

Routes: /eloquence
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    ANALYSIS_MODE,
    logger,
    verify_token,
)
from fastapi import HTTPException, Depends
from pydantic import BaseModel
from typing import Optional
import asyncio
import uuid
from datetime import datetime
import threading
from core.database import get_db
from fastapi import APIRouter

router = APIRouter()


@router.post("/eloquence/batches/check")
async def check_eloquence_batches(token: str = Depends(verify_token)):
    """
    Same idea as POST /batches/check, but for scripts/score_eloquence.py
    --batch's OpenAI Batch API jobs (core/eloquence_batch_processor.py).
    Distinct route/function/table from the other two batch-check endpoints —
    the eloquence backfill doesn't share state with first-analysis or rescan.
    """
    try:
        from core.eloquence_batch_processor import check_and_advance_eloquence_batches
        result = await asyncio.to_thread(check_and_advance_eloquence_batches)
        return {"success": True, "analysis_mode": ANALYSIS_MODE, **result}
    except Exception as e:
        logger.error(f"Eloquence batch check failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/eloquence/override")
async def override_eloquence(payload: dict, token: str = Depends(verify_token)):
    """
    Manual human correction for one or more posts the AI eloquence judge
    (core/eloquence.py) got wrong — flips is_eloquent to False so a false
    positive from scripts/score_eloquence.py drops out of the /eloquent
    page. db.override_eloquence_not_eloquent() logs each post's prior
    AI verdict/rationale to eloquence_overrides before overwriting it, so
    GET /eloquence/overrides can later be reviewed to refine
    ELOQUENCE_PROMPT — that's also why a shortcode that was already not
    eloquent is bucketed separately rather than counted as 'updated': it's
    not a fresh correction worth logging again.

    Also how the admin panel rejects a scoring candidate without spending an
    LLM call on it: a post with no verdict yet is marked not eloquent and
    counted as 'updated', with no log entry.
    """
    shortcodes = payload.get("shortcodes")
    if not isinstance(shortcodes, list) or not shortcodes or not all(isinstance(s, str) for s in shortcodes):
        raise HTTPException(status_code=400, detail="shortcodes must be a non-empty list of strings")

    db = get_db()
    updated, already_not_eloquent, not_found = [], [], []
    for shortcode in shortcodes:
        result = db.override_eloquence_not_eloquent(shortcode)
        if result in ("overridden", "rejected_unscored"):
            updated.append(shortcode)
        elif result == "already_not_eloquent":
            already_not_eloquent.append(shortcode)
        else:
            not_found.append(shortcode)

    logger.info(f"✅ Manually marked not eloquent: {updated}")
    return {
        "success": True,
        "updated": updated,
        "already_not_eloquent": already_not_eloquent,
        "not_found": not_found,
    }


@router.post("/eloquence/approve")
async def approve_eloquence(payload: dict, token: str = Depends(verify_token)):
    """
    The other half of the /eloquent page's per-card review: a human looked
    at the post and agrees it belongs there. Stamps analyses.eloquence_reviewed
    = 1 (db.approve_eloquence()) so the page can hide its approve/reject
    buttons for that card and filter to "unreviewed" — otherwise every fresh
    scoring run's new arrivals are indistinguishable from posts already
    checked. Nothing else changes; the verdict itself was already eloquent.
    """
    shortcodes = payload.get("shortcodes")
    if not isinstance(shortcodes, list) or not shortcodes or not all(isinstance(s, str) for s in shortcodes):
        raise HTTPException(status_code=400, detail="shortcodes must be a non-empty list of strings")

    db = get_db()
    buckets = {"approved": [], "already_approved": [], "not_eloquent": [], "not_found": []}
    for shortcode in shortcodes:
        buckets[db.approve_eloquence(shortcode)].append(shortcode)

    logger.info(f"✅ Eloquence approved: {buckets['approved']}")
    return {"success": True, **buckets}


@router.post("/eloquence/ignore")
async def ignore_eloquence(payload: dict, token: str = Depends(verify_token)):
    """
    The third choice next to approve and override: these posts are neither
    eloquent nor not eloquent. Works on scoring candidates and on posts that
    already have a verdict. They leave the /eloquent page and are never
    offered for scoring again (db.ignore_eloquence()).
    """
    shortcodes = payload.get("shortcodes")
    if not isinstance(shortcodes, list) or not shortcodes or not all(isinstance(s, str) for s in shortcodes):
        raise HTTPException(status_code=400, detail="shortcodes must be a non-empty list of strings")

    db = get_db()
    buckets = {"ignored": [], "already_ignored": [], "not_found": []}
    for shortcode in shortcodes:
        buckets[db.ignore_eloquence(shortcode)].append(shortcode)

    logger.info(f"✅ Eloquence ignored: {buckets['ignored']}")
    return {"success": True, **buckets}


@router.get("/eloquence/overrides")
async def list_eloquence_overrides(token: str = Depends(verify_token)):
    """Audit log of manual eloquence corrections (POST /eloquence/override) —
    each entry keeps the AI's original verdict/rationale so a cluster of
    similar overrides can point at what to fix in ELOQUENCE_PROMPT
    (core/eloquence.py)."""
    db = get_db()
    return {"success": True, "overrides": db.get_eloquence_overrides()}


# ── Eloquence scoring from the admin panel ───────────────────────────────
# Web-driven equivalent of scripts/score_eloquence.py: the candidate count
# list is previewed first (GET /eloquence/candidates) so the user can pick
# which posts to spend LLM calls on (POST /eloquence/score {shortcodes}, or
# {limit} for the first N), instead of the script's all-or-nothing run. Both share the script's own helpers so
# the CLI and the panel can't disagree on what "passes the criteria".
#
# Job state is in-memory only (no table): each post's verdict is written to
# `analyses` the moment it's scored, so a backend restart mid-run loses
# nothing but the progress readout — the unscored remainder simply shows up
# as candidates again. Single job at a time (409 otherwise), same as the
# import jobs.

_ELOQUENCE_SCORE_LOG_MAX_LINES = 200
_eloquence_score_job: Optional[dict] = None
_eloquence_score_lock = threading.Lock()


class EloquenceScoreRequest(BaseModel):
    # None = every candidate ("Score all"); otherwise only the first N.
    limit: Optional[int] = None
    # Only these posts (hand-picked in the admin panel). Ones that aren't
    # current candidates are ignored.
    shortcodes: Optional[list[str]] = None
    # Re-score posts that already have a verdict (scripts/score_eloquence.py
    # --force) — e.g. after an ELOQUENCE_PROMPT change.
    force: bool = False


def _eloquence_job_snapshot() -> Optional[dict]:
    with _eloquence_score_lock:
        if _eloquence_score_job is None:
            return None
        job = dict(_eloquence_score_job)
        job["log_tail"] = "".join(job.pop("_log_lines"))
        job.pop("_shortcodes")
        return job


def _run_eloquence_score_job(job_id: str, candidates: list, analysis_mode: str):
    """Background thread body for POST /eloquence/score. Drives
    scripts/score_eloquence.py's run_immediate()/run_batch() directly
    (api_common.py puts the scripts dir on sys.path at import time, so a
    lazy import here resolves)."""
    import score_eloquence as _score  # noqa: E402  (scripts/ is on sys.path)

    db = get_db()

    def _log(line: str):
        with _eloquence_score_lock:
            lines = _eloquence_score_job["_log_lines"]
            lines.append(line if line.endswith("\n") else line + "\n")
            del lines[:-_ELOQUENCE_SCORE_LOG_MAX_LINES]

    def _on_result(index: int, row: dict, verdict):
        with _eloquence_score_lock:
            job = _eloquence_score_job
            job["processed"] = index
            if verdict is None:
                job["failed"] += 1
            elif verdict:
                job["eloquent"] += 1
            else:
                job["not_eloquent"] += 1
        label = "FAILED (no parseable verdict)" if verdict is None else ("ELOQUENT" if verdict else "not eloquent")
        _log(f"[{index}/{len(candidates)}] {row['shortcode']} — {row['title']!r}: {label}")

    try:
        if analysis_mode == "batch":
            result = _score.run_batch(db, candidates)
            with _eloquence_score_lock:
                _eloquence_score_job.update(
                    processed=result["submitted"], submitted=result["submitted"],
                    batch_jobs=result["batch_jobs"],
                )
            _log(
                f"Submitted {result['submitted']} post(s) across {result['batch_jobs']} batch job(s). "
                "Results land on the next backend startup or POST /eloquence/batches/check."
            )
        else:
            _score.run_immediate(db, candidates, on_result=_on_result)
        with _eloquence_score_lock:
            _eloquence_score_job.update(status="complete", finished_at=datetime.utcnow().isoformat())
    except Exception as e:
        logger.error(f"Eloquence scoring job {job_id} failed: {e}")
        with _eloquence_score_lock:
            _eloquence_score_job.update(
                status="failed", finished_at=datetime.utcnow().isoformat(), error=str(e),
            )


@router.get("/eloquence/candidates")
async def eloquence_candidates(force: bool = False, token: str = Depends(verify_token)):
    """
    How many posts would scripts/score_eloquence.py score right now, with
    the same selection it uses (length threshold → not-yet-scored unless
    force → no batch in flight → filler-ratio pre-filter). The breakdown
    counts are returned so the admin panel can explain a small number.
    Nothing is scored here — this is the preview before POST /eloquence/score.

    `shortcodes` lists the candidates a client may show for hand-picking: it
    leaves out hidden/sensitive posts and any post the running job already
    has, so it can be shorter than candidate_count.
    """
    from core.eloquence import LENGTH_THRESHOLD, select_eloquence_candidates

    db = get_db()
    sel = await asyncio.to_thread(select_eloquence_candidates, db, force)
    with _eloquence_score_lock:
        job = _eloquence_score_job
        in_job = job["_shortcodes"] if job and job["status"] == "running" else frozenset()
    shortcodes = [
        c["shortcode"] for c in sel["candidates"]
        if c["shortcode"] not in in_job and db.is_post_visible(c["shortcode"])
    ]
    return {
        "success": True,
        "analysis_mode": ANALYSIS_MODE,
        "length_threshold": LENGTH_THRESHOLD,
        "force": force,
        "candidate_count": len(sel["candidates"]),
        "shortcodes": shortcodes,
        "total_over_threshold": sel["total_over_threshold"],
        "skipped_pending": sel["skipped_pending"],
        "skipped_prefilter": sel["skipped_prefilter"],
    }


@router.post("/eloquence/score")
async def start_eloquence_score(req: EloquenceScoreRequest, token: str = Depends(verify_token)):
    """
    Score the current candidates named in `shortcodes`, or without it the
    first `limit` (all of them when limit is null), in a background thread and return immediately with the job; poll
    GET /eloquence/score/status. Honors ANALYSIS_MODE exactly like the
    script: `immediate` scores synchronously post by post (the job stays
    'running' until the last one), `batch` submits OpenAI Batch jobs and
    completes as soon as they're submitted.

    Candidates are re-selected at start time, so the count the panel
    previewed may differ slightly if posts were analyzed in between.
    """
    global _eloquence_score_job

    if req.limit is not None and req.limit < 1:
        raise HTTPException(status_code=400, detail="limit must be a positive integer or null.")
    if req.shortcodes is not None and not req.shortcodes:
        raise HTTPException(status_code=400, detail="shortcodes must be a non-empty list or null.")

    from core.eloquence import select_eloquence_candidates

    with _eloquence_score_lock:
        if _eloquence_score_job and _eloquence_score_job["status"] == "running":
            raise HTTPException(status_code=409, detail="An eloquence scoring job is already running.")

    db = get_db()
    sel = await asyncio.to_thread(select_eloquence_candidates, db, req.force)
    candidates = sel["candidates"]
    if req.shortcodes is not None:
        wanted = set(req.shortcodes)
        candidates = [c for c in candidates if c["shortcode"] in wanted]
    if not candidates:
        raise HTTPException(status_code=400, detail="No posts currently pass the eloquence criteria.")
    if req.limit is not None:
        candidates = candidates[:req.limit]

    job_id = uuid.uuid4().hex
    with _eloquence_score_lock:
        # Re-check under the lock — two clicks racing past the check above
        # must not both start a thread.
        if _eloquence_score_job and _eloquence_score_job["status"] == "running":
            raise HTTPException(status_code=409, detail="An eloquence scoring job is already running.")
        _eloquence_score_job = {
            "id": job_id,
            "status": "running",
            "analysis_mode": ANALYSIS_MODE,
            "force": req.force,
            "requested": req.limit,
            "total": len(candidates),
            "candidate_count": len(sel["candidates"]),
            "processed": 0,
            "eloquent": 0,
            "not_eloquent": 0,
            "failed": 0,
            "submitted": 0,
            "batch_jobs": 0,
            "error": None,
            "started_at": datetime.utcnow().isoformat(),
            "finished_at": None,
            "_shortcodes": frozenset(c["shortcode"] for c in candidates),
            "_log_lines": [
                f"Scoring {len(candidates)} of {len(sel['candidates'])} candidate(s) "
                f"(mode: {ANALYSIS_MODE}{', re-scoring already-scored' if req.force else ''}).\n"
            ],
        }

    threading.Thread(
        target=_run_eloquence_score_job, args=(job_id, candidates, ANALYSIS_MODE), daemon=True,
    ).start()
    logger.info(f"🎙️ Eloquence scoring job {job_id}: {len(candidates)} post(s), mode={ANALYSIS_MODE}")
    return {"success": True, "data": _eloquence_job_snapshot()}


@router.get("/eloquence/score/status")
async def eloquence_score_status(token: str = Depends(verify_token)):
    """The most recent POST /eloquence/score job (running or finished) since
    this backend process started, or null — in-memory only, see the comment
    above _eloquence_score_job."""
    return {"success": True, "data": _eloquence_job_snapshot()}
