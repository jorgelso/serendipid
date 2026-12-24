"""
Follower snapshots.

Routes: /followers
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    verify_token,
)
from fastapi import HTTPException, Depends
from pydantic import BaseModel
from typing import Optional, List, Any
import asyncio
from core import followers
from fastapi import APIRouter

router = APIRouter()


# ── Follower snapshots (core/followers.py) ───────────────────────────────────
# Store Instagram's followers_N.json / following.json exports over time and
# diff them. Used by serendipid-web's unlinked /followers page.

class FollowerExportFile(BaseModel):
    filename: str = "export.json"
    data: Any


class FollowerSnapshotUpload(BaseModel):
    files: List[FollowerExportFile]
    # When the export was downloaded (ISO date/datetime). Defaults to now.
    taken_at: Optional[str] = None


@router.get("/followers/snapshots")
async def list_follower_snapshots(token: str = Depends(verify_token)):
    """List stored follower/following snapshots, newest first."""
    return {"success": True, "data": followers.list_snapshots()}


@router.post("/followers/snapshots")
async def upload_follower_snapshots(req: FollowerSnapshotUpload, token: str = Depends(verify_token)):
    """Store one snapshot per kind found in the uploaded export files
    (several followers_N.json files merge into one followers snapshot)."""
    try:
        created = await asyncio.to_thread(
            followers.import_files, [(f.filename, f.data) for f in req.files], req.taken_at
        )
        return {"success": True, "data": created}
    except followers.FollowerExportError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/followers/snapshots/{snapshot_id}")
async def delete_follower_snapshot(snapshot_id: int, token: str = Depends(verify_token)):
    if not followers.delete_snapshot(snapshot_id):
        raise HTTPException(status_code=404, detail="Snapshot not found.")
    return {"success": True}


@router.get("/followers/compare")
async def compare_follower_snapshots(old_id: int, new_id: int, token: str = Depends(verify_token)):
    """Who disappeared from / appeared in a snapshot between two exports."""
    try:
        return {"success": True, "data": followers.compare(old_id, new_id)}
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except followers.FollowerExportError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/followers/relationship")
async def follower_relationship(
    followers_id: Optional[int] = None,
    following_id: Optional[int] = None,
    token: str = Depends(verify_token),
):
    """Followers vs following: who doesn't follow you back, and vice versa.
    Defaults to the latest snapshot of each kind."""
    try:
        return {"success": True, "data": followers.relationship(followers_id, following_id)}
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except followers.FollowerExportError as e:
        raise HTTPException(status_code=400, detail=str(e))
