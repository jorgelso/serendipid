"""
Browse, search, sync and single-post management.

Routes: /recent, /search, /search-history, /recommendations/impressions, /categories, /category, /stats, /changelog, /sync, /post, /embeddings, /view-history
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    _active_processes,
    _active_processes_lock,
    _release_slot,
    logger,
    resolve_client_env,
    verify_token,
)
from fastapi import HTTPException, Query, Header, Depends
from fastapi.responses import Response
from typing import Optional, Dict, Any, List
from pydantic import BaseModel
import subprocess
import asyncio
import sys
import json
from core.database import get_db
from core.model_router import get_router
from core.categories import category_names
from core.languages import language_names
from core import rag
from fastapi import APIRouter

router = APIRouter()


@router.get("/recent")
async def get_recent_analyses(
    limit: int = Query(default=50, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    sort: str = Query(default="recent", pattern="^(recent|importance|date_saved|post_date)$"),
    token: str = Depends(verify_token),
):
    """
    Get recent analyses from database (lightweight — no analysis blobs)

    - Returns most recently analyzed content with UI-essential fields only
    - Supports pagination via offset
    - sort=recent (default): most recently analyzed first
    - sort=importance: highest importance score first (unscored posts last),
      analyzed_at as tie-breaker — see core/importance.py
    - sort=date_saved: real Instagram save date (oldest first), then
      analyzed_at for posts outside the backfill — see
      scripts/migrations/backfill_date_saved.py
    - sort=post_date: the content's own publish date (oldest first), same
      analyzed_at fallback — a distinct axis from date_saved ("when was
      this posted" vs. "when did I save it")
    - Default limit: 50, max: 1000
    - Requires API authentication
    """
    db = get_db()
    results = db.get_recent_light(limit=limit, offset=offset, sort=sort)
    total = db.get_total_count()

    return {
        "success": True,
        "count": len(results),
        "total": total,
        "offset": offset,
        "data": results
    }



@router.get("/vision-failed")
async def get_vision_failed_posts(token: str = Depends(verify_token)):
    """
    Posts whose vision step failed for at least one video/image file, so
    they were saved with a missing or partial visual analysis
    (analyses.visual_failed = 1). POST /reanalyze/bulk with their shortcodes
    redoes just the vision step from the stored media and clears the flag
    when it succeeds.
    """
    results = get_db().get_vision_failed_posts()
    return {"success": True, "count": len(results), "data": results}


@router.get("/sync")
async def sync_posts(
    since: str = Query(..., description="ISO timestamp — return posts updated after this time"),
    limit: int = Query(default=500, ge=1, le=1000),
    token: str = Depends(verify_token),
):
    """
    Delta sync endpoint — returns posts modified after the given timestamp.
    Used by the mobile app to incrementally update its local SQLite database.
    Only returns lightweight fields (no analysis blobs).
    """
    db = get_db()
    results = db.get_posts_since(since, limit=limit)

    return {
        "success": True,
        "count": len(results),
        "since": since,
        "data": results
    }



@router.get("/sync/deleted")
async def sync_deleted(
    since: str = Query(..., description="ISO timestamp — return posts deleted after this time"),
    token: str = Depends(verify_token),
):
    """
    Returns shortcodes of posts that were soft-deleted after the given timestamp.
    The mobile app uses this to remove posts from its local database.
    """
    db = get_db()
    results = db.get_deleted_since(since)

    return {
        "success": True,
        "count": len(results),
        "since": since,
        "data": results
    }



@router.get("/stats")
async def get_database_stats(token: str = Depends(verify_token)):
    """
    Get database statistics
    
    - Total documents
    - Storage usage
    - Category breakdown
    - Capacity information
    - Requires API authentication
    """
    db = get_db()
    stats = db.get_stats()
    
    return {
        "success": True,
        "data": stats
    }
    


@router.get("/categories")
async def get_all_categories(token: str = Depends(verify_token)):
    """
    Get all categories with post counts
    - Requires API authentication
    """
    db = get_db()
    stats = db.get_stats()
    category_counts = stats.get('categories', {})
    
    # Convert to list format with icons
    categories = []
    for cat, count in sorted(category_counts.items(), key=lambda x: -x[1]):
        categories.append({
            'id': cat.lower(),
            'name': cat,
            'count': count
        })
    
    return {
        "success": True,
        "categories": categories,
        # The full configured taxonomy (core/app_config.py), independent
        # of which categories currently have posts — lets clients offer
        # every valid label (e.g. in a category-editing dropdown) instead
        # of only ones already in use.
        "canonical": category_names(),
        "languages": language_names(),
        "total": sum(c['count'] for c in categories)
    }



@router.get("/changelog")
async def get_changelog(token: str = Depends(verify_token)):
    """
    Get the analysis pipeline/taxonomy changelog (newest version first),
    e.g. when categories were added or the pipeline changed in a way that
    makes older posts worth re-reviewing. See CURRENT_ANALYSIS_VERSION in
    core/database.py.
    - Requires API authentication
    """
    db = get_db()
    history = db.get_changelog()

    return {
        "success": True,
        "current_version": history[0]['version'] if history else None,
        "history": history
    }



@router.get("/category/{category}")
async def get_by_category(
    category: str,
    limit: int = Query(default=20, ge=1, le=100),
    token: str = Depends(verify_token)
):
    """
    Get analyses by category

    See GET /categories for the current list of valid category labels.
    - Requires API authentication
    """
    db = get_db()
    results = db.get_by_category(category, limit=limit)
    
    return {
        "success": True,
        "category": category,
        "count": len(results),
        "data": results
    }
    


@router.get("/search")
async def search_by_tags(
    tags: str = Query(..., description="Comma-separated tags to search"),
    limit: int = Query(default=20, ge=1, le=100),
    token: str = Depends(verify_token)
):
    """
    Search analyses by tags
    
    - Provide comma-separated tags
    - Example: travel,sikkim,budget
    - Requires API authentication
    """
    tag_list = [tag.strip() for tag in tags.split(',')]
    
    db = get_db()
    results = db.search_tags(tag_list, limit=limit)
    
    return {
        "success": True,
        "tags": tag_list,
        "count": len(results),
        "data": results
    }
    


@router.get("/search/semantic")
async def search_semantic(
    q: str = Query(..., description="Free-text topic/query to search for"),
    limit: int = Query(default=20, ge=1, le=100),
    min_similarity: float = Query(default=0.0, ge=0.0, le=1.0, description="Drop results below this cosine similarity"),
    token: str = Depends(verify_token),
    x_client_env: Optional[str] = Header(default=None, description="'dev' from a local `next dev` session; omitted/anything else counts as real usage")
):
    """
    Semantic search over analyzed posts by meaning, not just keyword overlap.
    Embeds the query with the same model used at analysis time
    (OpenAI text-embedding-3-small) and ranks stored posts by cosine
    similarity, computed in-process with numpy (no vector-search extension —
    unnecessary at this dataset's scale).

    Posts analyzed before embedding generation existed (or analyzed without
    an OPENAI_API_KEY configured) won't have an embedding and are excluded
    from results — run scripts/backfill_embeddings.py to fill those in.

    Requires API authentication.
    """
    router = get_router()
    db = get_db()

    # Reuse a prior embedding for the same normalized query text if one
    # exists (the `embeddings` table doubles as an embedding cache — see
    # get_cached_query_embedding) rather than re-calling the embedding
    # API for a repeated search (e.g. the /space search box resubmitting
    # the same term).
    query_embedding = db.get_cached_query_embedding(q)
    if not query_embedding:
        query_embedding = await asyncio.to_thread(router.generate_embedding, q)
    if not query_embedding:
        raise HTTPException(
            status_code=503,
            detail="Could not generate a query embedding — check OPENAI_API_KEY in backend/config/.api_keys."
        )

    try:
        db.log_search_query(q, query_embedding, source="search", client_env=resolve_client_env(x_client_env))
    except Exception as e:
        logger.warning(f"Failed to log search query: {e}")

    # Off the event loop: the first query after the library's
    # embeddings change rebuilds rag's cached index (parses every
    # stored vector once), and that must not stall /ping and every
    # other request while it runs.
    top = await asyncio.to_thread(
        rag.rank_posts, db, query_embedding, limit=limit, min_similarity=min_similarity
    )
    if not top:
        return {"success": True, "query": q, "count": 0, "data": []}

    results = []
    for similarity, shortcode in top:
        post = db.check_cache(shortcode)
        if not post:
            continue
        results.append({
            "shortcode": shortcode,
            "similarity": round(similarity, 4),
            "url": post.get("url", ""),
            "username": post.get("username", ""),
            "title": post.get("title", ""),
            "summary": post.get("summary", ""),
            "tags": post.get("tags", []),
            "category": post.get("category", ""),
            "thumbnail": post.get("thumbnail", ""),
        })

    return {"success": True, "query": q, "count": len(results), "data": results}


# Manual rating axes (distinct from the AI-scored `importance` column) —
# Netflix-style tri-state: null (default) | 'liked' | 'loved'.
RATING_VALUES = {None, 'liked', 'loved'}


@router.delete("/post/{shortcode}")
async def delete_post(shortcode: str, token: str = Depends(verify_token)):
    """Delete a post by shortcode, killing any active analysis subprocess"""
    try:
        db = get_db()

        # Kill active analysis subprocess if this post is currently being processed
        with _active_processes_lock:
            proc = _active_processes.pop(shortcode, None)
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
            logger.info(f"🛑 Killed active analysis for: {shortcode}")

        # Remove from queue (handles both 'queued' and 'processing' states)
        _release_slot(shortcode)

        result = db.delete_post(shortcode)

        if result:
            logger.info(f"✅ Deleted post: {shortcode}")
            return {
                "success": True,
                "message": "Post deleted successfully",
                "shortcode": shortcode
            }
        else:
            raise HTTPException(status_code=404, detail="Post not found")

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting post: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.put("/post/{shortcode}")
async def update_post(shortcode: str, updates: dict, token: str = Depends(verify_token)):
    """Update a post's category, title, summary, or mark it as reviewed"""
    try:
        db = get_db()

        # Only allow specific fields to be updated.
        # 'reviewed': true clears the needs_review flag (see db.update_post)
        # without re-running analysis — used when a post from before a
        # pipeline change turns out to already be good enough.
        allowed_fields = {
            'category', 'language', 'title', 'summary', 'reviewed',
            'enjoyment_rating', 'perceived_importance_rating', 'should_revisit',
            # 1-5 set by hand, or null to go back to the model's score.
            'importance',
        }
        filtered_updates = {k: v for k, v in updates.items() if k in allowed_fields}

        if not filtered_updates:
            raise HTTPException(status_code=400, detail="No valid fields to update")

        for field in ('enjoyment_rating', 'perceived_importance_rating'):
            if field in filtered_updates and filtered_updates[field] not in RATING_VALUES:
                raise HTTPException(
                    status_code=400,
                    detail=f"{field} must be null, 'liked', or 'loved'"
                )

        if 'should_revisit' in filtered_updates and not isinstance(filtered_updates['should_revisit'], bool):
            raise HTTPException(status_code=400, detail="should_revisit must be a boolean")

        updated_fields = list(filtered_updates)
        result = True
        if 'importance' in filtered_updates:
            importance = filtered_updates.pop('importance')
            if importance is not None and (type(importance) is not int or not 1 <= importance <= 5):
                raise HTTPException(status_code=400, detail="importance must be null or an integer from 1 to 5")
            result = db.set_manual_importance(shortcode, importance)
        if result and filtered_updates:
            result = db.update_post(shortcode, filtered_updates)

        if result:
            logger.info(f"✅ Updated post: {shortcode} - {updated_fields}")
            return {
                "success": True,
                "message": "Post updated successfully",
                "shortcode": shortcode,
                "updated_fields": updated_fields
            }
        else:
            raise HTTPException(status_code=404, detail="Post not found")
            
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating post: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ----------------------------------------------------------------------
# Personalization signals — feed serendipid-web's Home recommendation
# engine (src/lib/recommendations.ts). Deliberately NOT folded into
# /export: that payload is cached wholesale by every client, and a view
# log firing on every post open would invalidate/blow away the expensive
# posts+clustering cache for no reason. These are read separately instead.
# ----------------------------------------------------------------------

@router.post("/post/{shortcode}/view")
async def log_post_view(
    shortcode: str,
    token: str = Depends(verify_token),
    x_client_env: Optional[str] = Header(default=None, description="'dev' from a local `next dev` session; omitted/anything else counts as real usage")
):
    """Log a qualifying view (video >=60% watched, or non-video open >=20s —
    see serendipid-web's useQualifyingView hook for what qualifies). The
    frontend fires this fire-and-forget, so failures here should never
    surface to the user — return success:false rather than raising where
    reasonable."""
    try:
        db = get_db()
        ok = db.log_post_view(shortcode, client_env=resolve_client_env(x_client_env))
        return {"success": ok, "shortcode": shortcode}
    except Exception as e:
        logger.error(f"Error logging post view: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/view-history")
async def get_view_history(
    since: Optional[str] = Query(default=None, description="ISO timestamp; only return views at or after this time"),
    limit: int = Query(default=5000, ge=1, le=20000),
    token: str = Depends(verify_token)
):
    try:
        db = get_db()
        results = db.get_view_history(since=since, limit=limit)
        return {"success": True, "count": len(results), "data": results}
    except Exception as e:
        logger.error(f"Error fetching view history: {e}")
        raise HTTPException(status_code=500, detail=str(e))


class RecommendationImpressions(BaseModel):
    shortcodes: List[str]
    # Which feed showed them: the Home rail or the /rediscovery page.
    surface: str = "home"


@router.post("/recommendations/impressions")
async def log_recommendation_impressions(
    body: RecommendationImpressions,
    token: str = Depends(verify_token),
    x_client_env: Optional[str] = Header(default=None, description="'dev' from a local `next dev` session; omitted/anything else counts as real usage")
):
    """Record which posts a suggestions feed showed (one row per post per
    day per surface). The web engine demotes posts shown on several days
    without being opened."""
    surface = "rediscovery" if body.surface == "rediscovery" else "home"
    recorded = get_db().log_recommendation_impressions(
        body.shortcodes[:200], client_env=resolve_client_env(x_client_env), surface=surface
    )
    return {"success": True, "recorded": recorded}


@router.get("/recommendations/impressions")
async def get_recommendation_impressions(
    since: Optional[str] = Query(default=None, description="ISO timestamp; only return impressions at or after this time"),
    limit: int = Query(default=20000, ge=1, le=100000),
    token: str = Depends(verify_token)
):
    results = get_db().get_recommendation_impressions(since=since, limit=limit)
    return {"success": True, "count": len(results), "data": results}


@router.get("/search-history")
async def get_search_history(
    since: Optional[str] = Query(default=None, description="ISO timestamp; only return queries at or after this time"),
    limit: int = Query(default=2000, ge=1, le=10000),
    token: str = Depends(verify_token)
):
    try:
        db = get_db()
        results = db.get_search_history(since=since, limit=limit)
        return {"success": True, "count": len(results), "data": results}
    except Exception as e:
        logger.error(f"Error fetching search history: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# ─────────────────────────────────────────────────────────────────
# Import/Export endpoints
# ─────────────────────────────────────────────────────────────────

# Last GET /embeddings response, keyed by get_embeddings_fingerprint() so
# repeat requests skip re-parsing every stored vector's JSON text.
_embeddings_blob_cache: Dict[str, Any] = {"fingerprint": None, "blob": None}


def _build_embeddings_blob(db) -> tuple:
    """Pack every non-hidden post's embedding as little-endian float32.

    Layout: uint32 LE header length | UTF-8 JSON header, space-padded so the
    vectors start 4-byte aligned | float32 LE vectors, count x dim, in the
    header's shortcode order. Header: {"fingerprint", "dim", "count",
    "shortcodes"}. Vectors whose length isn't the library's most common
    dimension are skipped rather than mis-framing everything after them.
    """
    from array import array
    from collections import Counter
    import struct

    fingerprint = db.get_embeddings_fingerprint()
    if fingerprint and _embeddings_blob_cache["fingerprint"] == fingerprint:
        return fingerprint, _embeddings_blob_cache["blob"]

    rows = db.get_all_embeddings()
    dims = Counter(len(r["embedding"]) for r in rows)
    dim = dims.most_common(1)[0][0] if dims else 0
    shortcodes = []
    values = array("f")
    for r in rows:
        if len(r["embedding"]) != dim:
            continue
        shortcodes.append(r["shortcode"])
        values.extend(r["embedding"])
    if sys.byteorder != "little":
        values.byteswap()

    header = json.dumps(
        {"fingerprint": fingerprint, "dim": dim, "count": len(shortcodes), "shortcodes": shortcodes}
    ).encode("utf-8")
    header += b" " * ((-(4 + len(header))) % 4)
    blob = struct.pack("<I", len(header)) + header + values.tobytes()

    _embeddings_blob_cache["fingerprint"] = fingerprint
    _embeddings_blob_cache["blob"] = blob
    return fingerprint, blob


@router.get("/embeddings")
async def get_embeddings(token: str = Depends(verify_token)):
    """
    Every non-hidden post's embedding as one binary float32 blob (see
    _build_embeddings_blob for the layout) — about 6 KB per post versus
    ~30 KB of JSON text in /export, and readable client-side as a
    Float32Array with no parsing. Pair with /export?include_embeddings=false:
    its `embeddings_fingerprint` matches the X-Embeddings-Fingerprint header
    here, so clients only refetch when the vectors actually changed.

    Requires API authentication.
    """
    fingerprint, blob = _build_embeddings_blob(get_db())
    return Response(
        content=blob,
        media_type="application/octet-stream",
        headers={"X-Embeddings-Fingerprint": fingerprint},
    )
