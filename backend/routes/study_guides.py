"""
Study guides.

Routes: /study-guide, /study-guide-collections, /study-guide-reel-history, /study-guides
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    logger,
    resolve_client_env,
    verify_token,
)
from fastapi import HTTPException, Query, Header, Depends
from fastapi.responses import Response
from pydantic import BaseModel
from typing import Optional, List
import asyncio
import re
import threading
from core.database import get_db
from core.model_router import get_router
from core import study_guide
from core import study_guide_pdf
from fastapi import APIRouter

router = APIRouter()


class StudyGuideCreate(BaseModel):
    shortcodes: List[str]
    # What this was generated from, freeform but with a recognizable prefix
    # ("Board: ...", "Search: ...", "Theme/Idea/Cluster: ...", "3D space
    # selection") stamped by every serendipid-web caller — the only
    # source-of-truth for "what kind of thing" a collection is (a separate
    # machine-readable source_type field was tried and removed: every
    # caller that would set it also sets this label with a parseable
    # prefix, so it never carried information the label didn't).
    # serendipid-web's /study-guides corkboard parses this prefix to
    # color-code each pile (src/lib/studyGuideSource.ts).
    source_label: Optional[str] = None
    # Optional semantic sub-groups (e.g. a theme's micro-clusters, each a
    # list of shortcodes) for the >MAX_STUDY_GUIDE_POSTS chunking pipeline
    # to pack chunks along — see core/study_guide.py's chunk_posts(). Falls
    # back to even positional chunking when omitted (a plain selection/
    # search result has no known sub-structure).
    groups: Optional[List[List[str]]] = None


def _run_study_guide_pipeline(db, router, posts, groups, source_label, collection_id):
    """Runs core/study_guide.py's pipeline in a background thread (started
    by POST /study-guide, below) and persists each guide the moment it's
    generated, not batched until the whole pipeline finishes — see
    generate_study_guide_pipeline()'s docstring for why: a crash/restart
    mid-run should only lose whatever guide was actively in flight, not
    every guide already completed. Marks the collection 'complete' or
    'failed' on the way out; guides already saved before a failure are left
    in place either way.
    """
    def on_guide(g):
        db.create_study_guide(
            title=g["title"],
            content=g["content"],
            shortcodes=g["shortcodes"],
            excluded_shortcodes=g["excluded_shortcodes"],
            source_label=source_label,
            collection_id=collection_id,
            role=g["role"],
            position=g["position"],
            model=g.get("model"),
        )

    try:
        study_guide.generate_study_guide_pipeline(router, posts, groups, on_guide=on_guide)
        db.update_study_guide_collection_status(collection_id, "complete")
    except Exception as e:
        logger.warning(f"Study guide pipeline failed for collection {collection_id}: {e}")
        db.update_study_guide_collection_status(collection_id, "failed", error=str(e))


@router.post("/study-guide")
async def create_study_guide(
    req: StudyGuideCreate,
    token: str = Depends(verify_token),
    x_client_env: Optional[str] = Header(default=None, description="'dev' from a local `next dev` session; omitted/anything else counts as real usage")
):
    """
    Kick off an on-demand study-guide "collection" distilling a user-picked
    set of posts (a selection, search result, or theme/cluster from
    serendipid-web) into one or more markdown docs — see core/study_guide.py
    for the full pipeline.

    Returns IMMEDIATELY with the (initially empty) collection — the actual
    LLM pipeline runs in a background thread (_run_study_guide_pipeline,
    above), so the caller never has to hold a connection open for however
    long generation takes (potentially several minutes for a large,
    multi-call request). Poll GET /study-guide-collections/{id} to watch
    `status` ('generating' -> 'complete'/'failed') and `guides` fill in —
    each guide is persisted the instant it's generated, not all at once at
    the end.

    At or under MAX_STUDY_GUIDE_POSTS this is one LLM call and one saved
    guide. Above it, by explicit user request, the pipeline runs BOTH a
    whole-selection pass and a chunked-then-merged pass and reconciles them
    into a final guide — every intermediate guide (full/merge/chunk) is
    persisted alongside the final one as siblings in the same collection,
    none are deleted. Every call is pinned to OpenAI's STUDY_GUIDE_MODEL
    specifically (no Groq/Gemini/OpenRouter/Ollama fallback) — also an
    explicit product decision, not a technical necessity.

    Requires API authentication.
    """
    shortcodes = list(dict.fromkeys(s for s in req.shortcodes if s))
    if not shortcodes:
        raise HTTPException(status_code=400, detail="shortcodes must not be empty.")
    if len(shortcodes) > study_guide.ABSOLUTE_MAX_STUDY_GUIDE_POSTS:
        raise HTTPException(
            status_code=400,
            detail=f"Too many posts selected ({len(shortcodes)}) — the absolute limit is "
                   f"{study_guide.ABSOLUTE_MAX_STUDY_GUIDE_POSTS} per generation."
        )
    db = get_db()
    posts = [p for p in db.get_posts_by_shortcodes(shortcodes) if db.is_post_visible(p["shortcode"])]
    if not posts:
        raise HTTPException(status_code=404, detail="None of the given shortcodes were found.")

    try:
        count = study_guide.expected_guide_count(posts, req.groups)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    collection = db.create_study_guide_collection(
        source_label=req.source_label, status="generating", expected_guide_count=count
    )
    if not collection:
        raise HTTPException(status_code=500, detail="Could not create the study guide collection.")

    # Choosing a post as study-guide source material is a real but
    # WEAKER interest signal than actually watching it — record it
    # separately (reels_study_guide), never into post_views, so the Home
    # recommendation engine (serendipid-web/src/lib/recommendations.ts)
    # can keep real qualifying views ranked above it. Best-effort and
    # must never block generation from starting.
    db.record_study_guide_reels(collection["id"], shortcodes, client_env=resolve_client_env(x_client_env))

    router = get_router()
    threading.Thread(
        target=_run_study_guide_pipeline,
        args=(db, router, posts, req.groups, req.source_label, collection["id"]),
        daemon=True,
    ).start()

    return {"success": True, "data": collection}


@router.get("/study-guides")
async def list_study_guides(token: str = Depends(verify_token)):
    """
    List all saved study guides across every collection, newest first.

    Requires API authentication.
    """
    db = get_db()
    guides = db.get_study_guides()
    return {"success": True, "count": len(guides), "data": guides}


@router.get("/study-guides/{study_guide_id}")
async def get_study_guide(study_guide_id: int, token: str = Depends(verify_token)):
    """
    Return a single saved study guide.

    Requires API authentication.
    """
    db = get_db()
    guide = db.get_study_guide(study_guide_id)
    if not guide:
        raise HTTPException(status_code=404, detail="Study guide not found.")
    return {"success": True, "data": guide}


@router.delete("/study-guides/{study_guide_id}")
async def delete_study_guide(study_guide_id: int, token: str = Depends(verify_token)):
    """
    Delete a single saved study guide (not its collection or siblings).

    Requires API authentication.
    """
    db = get_db()
    if not db.delete_study_guide(study_guide_id):
        raise HTTPException(status_code=404, detail="Study guide not found.")
    return {"success": True}


@router.get("/study-guides/{study_guide_id}/pdf")
async def get_study_guide_pdf(study_guide_id: int, token: str = Depends(verify_token)):
    """
    Render a saved study guide's markdown content as a PDF, on demand (see
    core/study_guide_pdf.py — nothing is persisted to disk, always rendered
    fresh from the stored content).

    Requires API authentication.
    """
    db = get_db()
    guide = db.get_study_guide(study_guide_id)
    if not guide:
        raise HTTPException(status_code=404, detail="Study guide not found.")
    pdf_bytes = await asyncio.to_thread(
        study_guide_pdf.render_study_guide_pdf, guide.get("title") or "Study Guide", guide["content"]
    )
    safe_name = re.sub(r'[^A-Za-z0-9._-]+', '_', guide.get("title") or f"study-guide-{study_guide_id}")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{safe_name}.pdf"'},
    )


@router.get("/study-guides/{study_guide_id}/thumbnail")
async def get_study_guide_thumbnail(study_guide_id: int, token: str = Depends(verify_token)):
    """
    Rasterize the first page of a saved study guide's PDF as a PNG — used by
    serendipid-web's collection view for a thumbnail grid. Rendered once per
    guide content and then served from the on-disk cache (see
    core/study_guide_pdf.py's get_cached_study_guide_thumbnail).

    Requires API authentication.
    """
    db = get_db()
    guide = db.get_study_guide(study_guide_id)
    if not guide:
        raise HTTPException(status_code=404, detail="Study guide not found.")
    png_bytes = await asyncio.to_thread(
        study_guide_pdf.get_cached_study_guide_thumbnail,
        study_guide_id,
        guide.get("title") or "Study Guide",
        guide["content"],
    )
    return Response(content=png_bytes, media_type="image/png")


@router.get("/study-guide-collections")
async def list_study_guide_collections(token: str = Depends(verify_token)):
    """
    List all study guide collections, newest first, each with its member
    guides attached (ordered: final, full, merge, then individual chunks).

    Requires API authentication.
    """
    db = get_db()
    collections = db.get_study_guide_collections()
    return {"success": True, "count": len(collections), "data": collections}


@router.get("/study-guide-collections/{collection_id}")
async def get_study_guide_collection(collection_id: int, token: str = Depends(verify_token)):
    """
    Return a single study guide collection with its member guides attached.

    Requires API authentication.
    """
    db = get_db()
    collection = db.get_study_guide_collection(collection_id)
    if not collection:
        raise HTTPException(status_code=404, detail="Study guide collection not found.")
    return {"success": True, "data": collection}


@router.delete("/study-guide-collections/{collection_id}")
async def delete_study_guide_collection(collection_id: int, token: str = Depends(verify_token)):
    """
    Delete a study guide collection and every guide in it.

    Requires API authentication.
    """
    db = get_db()
    if not db.delete_study_guide_collection(collection_id):
        raise HTTPException(status_code=404, detail="Study guide collection not found.")
    return {"success": True}


@router.post("/study-guide-collections/{collection_id}/opened")
async def mark_study_guide_collection_opened(collection_id: int, token: str = Depends(verify_token)):
    """
    Stamp this collection's last_opened_at — fired by serendipid-web's
    /study-guides/[id] page every time a guide within it is actually
    opened. Feeds the Home recommendation engine's reels_study_guide signal
    (see GET /study-guide-reel-history) alongside how long ago the
    collection was generated: reopening an old study guide nudges its
    source reels' recommendation weight back up, the same way rewatching a
    post does for a real view.

    Fire-and-forget from the frontend — failures here should never surface
    to the user, so this returns success:false rather than raising where
    reasonable.

    Requires API authentication.
    """
    try:
        db = get_db()
        ok = db.mark_study_guide_collection_opened(collection_id)
        return {"success": ok}
    except Exception as e:
        logger.error(f"Error marking study guide collection opened: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/study-guide-reel-history")
async def get_study_guide_reel_history(
    since: Optional[str] = Query(default=None, description="ISO timestamp; only return links created at or after this time"),
    limit: int = Query(default=20000, ge=1, le=20000),
    token: str = Depends(verify_token)
):
    """Read-side of the reels_study_guide signal (see that table's CREATE
    comment in core/database.py) — the Home recommendation engine's weaker,
    separate-from-post_views "used as study guide source material" history.
    Each row's opened_at reflects its owning collection's last_opened_at."""
    try:
        db = get_db()
        results = db.get_study_guide_reel_history(since=since, limit=limit)
        return {"success": True, "count": len(results), "data": results}
    except Exception as e:
        logger.error(f"Error fetching study guide reel history: {e}")
        raise HTTPException(status_code=500, detail=str(e))
