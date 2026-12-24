"""
Collections (Instagram folders) and boards (hand-made).

Routes: /collections, /boards
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    _hidden_shortcodes,
    _preserve_hidden_members,
    _redact_collections,
    verify_token,
)
from fastapi import HTTPException, Depends
from pydantic import BaseModel
from typing import Optional, List
import uuid
from core.database import get_db
from core import sensitive
from fastapi import APIRouter

router = APIRouter()


# ─────────────────────────────────────────────────────────────────
# Collections endpoints
# ──────────────────────────────────────────────────────────────────

class CollectionUpsertRequest(BaseModel):
    id: str
    name: str
    icon: str = "📁"
    post_ids: List[str] = []
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class CollectionPostsRequest(BaseModel):
    post_ids: List[str]


def _redact_board(board, db):
    """Same as _redact_collections() for a board and its subcollections."""
    hidden = _hidden_shortcodes(db)
    if not hidden or not board:
        return board
    board = {**board, "post_ids": [sc for sc in board.get("post_ids") or [] if sc not in hidden]}
    if board.get("subcollections"):
        board["subcollections"] = [
            {**sub, "post_ids": [sc for sc in sub.get("post_ids") or [] if sc not in hidden]}
            for sub in board["subcollections"]
        ]
    return board


@router.get("/collections")
async def get_collections(token: str = Depends(verify_token)):
    """Return all collections stored on the server."""
    db = get_db()
    return {"success": True, "data": _redact_collections(db.get_collections(), db)}


@router.post("/collections")
async def upsert_collection(req: CollectionUpsertRequest, token: str = Depends(verify_token)):
    """Create or fully replace a collection (upsert by id)."""
    if sensitive.is_excluded_folder(req.name):
        raise HTTPException(status_code=400, detail=f"'{req.name.strip()}' is never stored as a collection")
    db = get_db()
    saved = db.upsert_collection(
        req.id, req.name, req.icon, _preserve_hidden_members(db, req.id, req.post_ids),
        req.created_at, req.updated_at
    )
    if saved:
        redacted = _redact_collections([saved], db)
        return {"success": True, "data": redacted[0] if redacted else None}
    raise HTTPException(status_code=500, detail="Failed to save collection")


@router.put("/collections/{collection_id}/posts")
async def update_collection_posts(collection_id: str, req: CollectionPostsRequest,
                                   token: str = Depends(verify_token)):
    """Replace the post_ids list for a collection."""
    db = get_db()
    ok = db.update_collection_posts(collection_id, _preserve_hidden_members(db, collection_id, req.post_ids))
    if ok:
        redacted = _redact_collections([db.get_collection(collection_id)], db)
        return {"success": True, "data": redacted[0] if redacted else None}
    raise HTTPException(status_code=404, detail="Collection not found")


@router.delete("/collections/{collection_id}")
async def delete_collection(collection_id: str, token: str = Depends(verify_token)):
    """Delete a collection by id. The default Watch Later cannot be deleted."""
    if collection_id == "default_watch_later":
        raise HTTPException(status_code=403, detail="Cannot delete the default Watch Later collection")
    db = get_db()
    ok = db.delete_collection(collection_id)
    if ok:
        return {"success": True, "message": "Collection deleted"}
    raise HTTPException(status_code=404, detail="Collection not found")


# ─────────────────────────────────────────────────────────────────
# Boards endpoints — user-curated collections created from
# serendipid-web's /boards page. See core/database.py's schema comment
# above `boards`/`board_subcollections` for how this differs from the
# Instagram-import-driven Collections above.
# ─────────────────────────────────────────────────────────────────

class BoardCreateRequest(BaseModel):
    name: str
    icon: str = "🗂️"


class BoardUpdateRequest(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None


class SubcollectionCreateRequest(BaseModel):
    name: str
    icon: str = "📁"


@router.get("/boards")
async def get_boards(token: str = Depends(verify_token)):
    """Return all boards, each with its subcollections attached."""
    db = get_db()
    return {"success": True, "data": [_redact_board(b, db) for b in db.get_boards()]}


@router.post("/boards")
async def create_board(req: BoardCreateRequest, token: str = Depends(verify_token)):
    """Create a new, empty board."""
    db = get_db()
    board_id = str(uuid.uuid4())
    saved = db.create_board(board_id, req.name, req.icon)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=500, detail="Failed to create board")


@router.get("/boards/{board_id}")
async def get_board(board_id: str, token: str = Depends(verify_token)):
    """Return a single board (with its subcollections attached) by id."""
    db = get_db()
    board = db.get_board(board_id)
    if board:
        return {"success": True, "data": _redact_board(board, db)}
    raise HTTPException(status_code=404, detail="Board not found")


@router.put("/boards/{board_id}")
async def rename_board(board_id: str, req: BoardUpdateRequest, token: str = Depends(verify_token)):
    """Rename a board and/or change its icon."""
    db = get_db()
    saved = db.rename_board(board_id, req.name, req.icon)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Board not found")


@router.delete("/boards/{board_id}")
async def delete_board(board_id: str, token: str = Depends(verify_token)):
    """Delete a board and every subcollection nested under it."""
    db = get_db()
    ok = db.delete_board(board_id)
    if ok:
        return {"success": True, "message": "Board deleted"}
    raise HTTPException(status_code=404, detail="Board not found")


@router.post("/boards/{board_id}/posts/{shortcode}")
async def add_post_to_board(board_id: str, shortcode: str, token: str = Depends(verify_token)):
    """Add one post directly to a board (no-op if already present)."""
    db = get_db()
    saved = db.add_post_to_board(board_id, shortcode)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Board not found")


@router.delete("/boards/{board_id}/posts/{shortcode}")
async def remove_post_from_board(board_id: str, shortcode: str, token: str = Depends(verify_token)):
    """Remove one post from a board's direct post_ids."""
    db = get_db()
    saved = db.remove_post_from_board(board_id, shortcode)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Board not found")


@router.post("/boards/{board_id}/subcollections")
async def create_board_subcollection(board_id: str, req: SubcollectionCreateRequest,
                                      token: str = Depends(verify_token)):
    """Create a new, empty subcollection nested under a board."""
    db = get_db()
    sub_id = str(uuid.uuid4())
    saved = db.create_board_subcollection(sub_id, board_id, req.name, req.icon)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Board not found")


@router.put("/boards/{board_id}/subcollections/{sub_id}")
async def rename_board_subcollection(board_id: str, sub_id: str, req: BoardUpdateRequest,
                                      token: str = Depends(verify_token)):
    """Rename a subcollection and/or change its icon."""
    db = get_db()
    saved = db.rename_board_subcollection(sub_id, req.name, req.icon)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Subcollection not found")


@router.delete("/boards/{board_id}/subcollections/{sub_id}")
async def delete_board_subcollection(board_id: str, sub_id: str, token: str = Depends(verify_token)):
    """Delete a single subcollection (its parent board and siblings are untouched)."""
    db = get_db()
    ok = db.delete_board_subcollection(sub_id)
    if ok:
        return {"success": True, "message": "Subcollection deleted"}
    raise HTTPException(status_code=404, detail="Subcollection not found")


@router.post("/boards/{board_id}/subcollections/{sub_id}/posts/{shortcode}")
async def add_post_to_subcollection(board_id: str, sub_id: str, shortcode: str,
                                     token: str = Depends(verify_token)):
    """Add one post to a subcollection (no-op if already present)."""
    db = get_db()
    saved = db.add_post_to_subcollection(sub_id, shortcode)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Subcollection not found")


@router.delete("/boards/{board_id}/subcollections/{sub_id}/posts/{shortcode}")
async def remove_post_from_subcollection(board_id: str, sub_id: str, shortcode: str,
                                          token: str = Depends(verify_token)):
    """Remove one post from a subcollection."""
    db = get_db()
    saved = db.remove_post_from_subcollection(sub_id, shortcode)
    if saved:
        return {"success": True, "data": saved}
    raise HTTPException(status_code=404, detail="Subcollection not found")
