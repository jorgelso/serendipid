"""
The Life and Style sections: research made outside the app, the owner's
answers and marks, and the pictures they upload as references.

Routes: /personal
Registered on the app by api.py. The work itself is in core/personal.py,
which reads a results database named by PERSONAL_DIR and writes only to a
feedback file beside it. No route here calls a model.
"""

from api_common import verify_token
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from core import personal
from core.database import get_db

router = APIRouter()


def _ready():
    if not personal.available():
        raise HTTPException(status_code=404, detail="The Life and Style sections are not set up on this backend (PERSONAL_DIR).")


def _showable(shortcodes):
    return get_db().showable_posts(shortcodes)


@router.get("/personal/status")
def get_status(token: str = Depends(verify_token)):
    """Whether the sections are set up, and what they hold."""
    return {"success": True, "available": personal.available(), **(personal.status() if personal.available() else {})}


@router.get("/personal/documents/{name}")
def get_document(name: str, token: str = Depends(verify_token)):
    """One written result as markdown: life_plan, taste_profile, wardrobe_plan, ..."""
    _ready()
    document = personal.document(name)
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"success": True, "document": document}


@router.get("/personal/questions")
def get_questions(section: Literal["life", "style"], token: str = Depends(verify_token)):
    _ready()
    return {"success": True, "questions": personal.questions(section)}


@router.get("/personal/life/now")
def get_life_now(token: str = Depends(verify_token)):
    _ready()
    return {"success": True, "now": personal.life_now()}


@router.get("/personal/life/practices")
def get_life_practices(token: str = Depends(verify_token)):
    _ready()
    return {"success": True, **personal.life_practices(_showable)}


@router.get("/personal/life/claims")
def get_life_claims(token: str = Depends(verify_token)):
    _ready()
    return {"success": True, **personal.life_claims(_showable)}


@router.get("/personal/style/references")
def get_style_references(token: str = Depends(verify_token)):
    _ready()
    return {"success": True, **personal.style_references(_showable)}


@router.get("/personal/style/outfits")
def get_style_outfits(token: str = Depends(verify_token)):
    """Outfits made from the owner's taste, and whether they asked for men's, women's or both."""
    _ready()
    return {"success": True, **personal.style_outfits(_showable)}


@router.get("/personal/style/outfits/{outfit_id}/photos/{name}", include_in_schema=False)
def get_outfit_photo(outfit_id: str, name: str, token: str = Depends(verify_token)):
    _ready()
    path = personal.outfit_photo_path(outfit_id, name, _showable)
    if not path:
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(str(path), media_type="image/jpeg")


@router.get("/personal/style/pieces")
def get_style_pieces(token: str = Depends(verify_token)):
    _ready()
    return {"success": True, **personal.style_pieces()}


@router.get("/personal/style/pieces/{piece_id}/images/{name}", include_in_schema=False)
def get_piece_image(piece_id: str, name: str, token: str = Depends(verify_token)):
    _ready()
    path = personal.piece_image_path(piece_id, name)
    if not path:
        raise HTTPException(status_code=404, detail="Not found")
    kinds = {".png": "image/png", ".webp": "image/webp"}
    return FileResponse(str(path), media_type=kinds.get(path.suffix.lower(), "image/jpeg"))


@router.get("/personal/style/frames/{shortcode}/{name}", include_in_schema=False)
def get_style_frame(shortcode: str, name: str, token: str = Depends(verify_token)):
    _ready()
    path = personal.frame_path(shortcode, name, _showable)
    if not path:
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(str(path), media_type="image/jpeg")


class FeedbackRequest(BaseModel):
    section: Literal["life", "style"]
    kind: str = Field(max_length=20)
    target: str = Field(default="", max_length=80)
    value: str = Field(default="", max_length=4000)
    note: str = Field(default="", max_length=8000)


@router.post("/personal/feedback")
def post_feedback(req: FeedbackRequest, token: str = Depends(verify_token)):
    """One thing the owner did: a tick, a mark, an answer, a note."""
    _ready()
    try:
        return {"success": True, **personal.add_feedback(req.section, req.kind, req.target, req.value, req.note)}
    except personal.Refused as error:
        raise HTTPException(status_code=400, detail=str(error))


@router.get("/personal/uploads")
def get_uploads(kind: Optional[Literal["reference", "own"]] = None, token: str = Depends(verify_token)):
    _ready()
    return {"success": True, "uploads": personal.uploads(kind)}


@router.post("/personal/uploads")
async def post_uploads(
    files: List[UploadFile] = File(..., description="Pictures: JPEG, PNG or WebP."),
    kind: Literal["reference", "own"] = Form("reference"),
    note: str = Form(""),
    source: str = Form(""),
    token: str = Depends(verify_token),
):
    """Store pictures of clothes the owner likes (reference) or has (own).
    Each file is answered for on its own, so one bad file does not lose the rest."""
    _ready()
    results = []
    for file in files[:30]:
        # One byte past the limit is enough to know it is too large.
        data = await file.read(personal.MAX_UPLOAD_BYTES + 1)
        try:
            results.append({"name": file.filename, **personal.add_upload(data, file.filename or "", kind, note, source)})
        except personal.Refused as error:
            results.append({"name": file.filename, "error": str(error)})
    return {"success": True, "results": results}


@router.get("/personal/uploads/{upload_id}/file", include_in_schema=False)
def get_upload_file(upload_id: str, token: str = Depends(verify_token)):
    _ready()
    found = personal.upload_file(upload_id)
    if not found:
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(str(found[0]), media_type=found[1], headers={"X-Content-Type-Options": "nosniff"})


class UploadChange(BaseModel):
    note: Optional[str] = Field(default=None, max_length=4000)
    source: Optional[str] = Field(default=None, max_length=1000)
    kind: Optional[Literal["reference", "own"]] = None


@router.patch("/personal/uploads/{upload_id}")
def patch_upload(upload_id: str, req: UploadChange, token: str = Depends(verify_token)):
    _ready()
    if not personal.update_upload(upload_id, req.note, req.source, req.kind):
        raise HTTPException(status_code=404, detail="Picture not found")
    return {"success": True}


@router.delete("/personal/uploads/{upload_id}")
def delete_upload(upload_id: str, token: str = Depends(verify_token)):
    _ready()
    if not personal.delete_upload(upload_id):
        raise HTTPException(status_code=404, detail="Picture not found")
    return {"success": True}
