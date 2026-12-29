"""
Backup export/import, reset and Instagram export import jobs.

Routes: /export, /import, /reset, /instagram-export
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    API_SELF_PORT,
    BACKEND_DIR,
    _INSTAGRAM_EXPORT_SCRIPTS_DIR,
    _STATIC_DIR,
    _preserve_hidden_members,
    _redact_collections,
    logger,
    set_api_token,
    verify_token,
)
from fastapi import BackgroundTasks, HTTPException, Query, Depends, UploadFile, File, Body
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError
from typing import Optional, List, Dict, Any, Literal
import subprocess
import asyncio
import sys
import os
import json
import uuid
import zipfile
import io
from datetime import datetime
import threading
import time
from pathlib import Path
from core.database import get_db
from core import app_config
from core.access_token import generate_token as generate_api_token, write_token
import import_saved_instagram as _ig_import
from fastapi import APIRouter

router = APIRouter()


# Allowed fields for import validation
# Every post column GET /export writes that POST /import restores. Keep in
# step with core/database.py's save_analysis() + restore_post_extras(): a
# column missing here is silently dropped by a backup/restore round trip.
ALLOWED_POST_FIELDS = {
    'shortcode', 'url', 'username', 'content_type', 'post_date',
    'likes', 'thumbnail', 'title', 'summary', 'tags', 'music', 'category',
    'visual_analysis', 'audio_transcription', 'text_analysis', 'analysis_version',
    'language', 'media_files', 'enjoyment_rating', 'perceived_importance_rating',
    'should_revisit', 'source_hashtags', 'embedding', 'importance',
    'importance_reason', 'model_used', 'transcription_backend', 'caption',
    'date_saved', 'analyzed_at', 'analyzers_current_at', 'is_eloquent',
    'eloquence_rationale', 'is_tutorial', 'eloquence_reviewed', 'visual_failed',
    'rated_at', 'importance_source', 'ai_importance', 'importance_model',
    'eloquence_ignored',
}

class CreativeScope(BaseModel):
    shortcode: str
    in_scope: bool


class CreativeWrong(BaseModel):
    shortcode: str
    kind: str
    text: str


class CreativeProject(BaseModel):
    title: str
    status: Literal["idea", "doing", "done", "dropped"]
    source: Literal["app", "manual"]
    idea: dict
    notes: str = ""
    board_id: Optional[str] = None
    created_at: str
    updated_at: str


class CreativeClaim(BaseModel):
    text: Optional[str] = None
    name: Optional[str] = None
    source: Literal["app", "owner", "manual"] = "owner"
    answer: Optional[Literal["yes", "no"]] = None
    posts: List[str] = []


class CreativeFind(BaseModel):
    kind: str
    key: str
    technique: Optional[str] = None
    posts: List[str] = []
    facts: dict = {}
    answer: Optional[Literal["kept", "dismissed"]] = None
    created_at: str


class CreativeChoices(BaseModel):
    scope: List[CreativeScope] = []
    wrong: List[CreativeWrong] = []
    references: List[str] = []
    projects: List[CreativeProject] = []
    claims: List[CreativeClaim] = []
    finds: List[CreativeFind] = []


class ImportData(BaseModel):
    version: Optional[str] = None
    posts: List[dict] = []
    collections: List[dict] = []
    creative: Optional[CreativeChoices] = None


# ─────────────────────────────────────────────────────────────────
# Reset endpoints (admin only)
# ─────────────────────────────────────────────────────────────────

@router.post("/reset/api-token")
async def reset_api_token(token: str = Depends(verify_token)):
    """
    Reset the API token. A new token will be generated.
    - Requires API authentication
    - Returns the new token
    """
    try:
        new_token = generate_api_token()

        # Save to file (write_token keeps it owner-readable only)
        write_token(new_token)

        # Update in-memory token so it takes effect immediately
        set_api_token(new_token)
        
        logger.warning("API token was reset by a client")
        
        return {
            "success": True,
            "new_token": new_token,
            "message": "API token has been reset. Update this token in your mobile app settings."
        }
    except Exception as e:
        logger.error(f"Error resetting API token: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/reset/database")
async def reset_database(
    token: str = Depends(verify_token),
    confirm: str = Body(..., description="Must be 'DELETE_ALL' to confirm")
):
    """
    Reset (clear) the database. This will delete all posts and collections.
    - Requires API authentication
    - Requires confirm='DELETE_ALL' in body
    """
    if confirm != "DELETE_ALL":
        raise HTTPException(status_code=400, detail="Confirmation required: pass confirm='DELETE_ALL'")
    
    try:
        db = get_db()

        # Delete all posts/collections/queue entries in SQLite
        conn = db._conn
        cur_posts = conn.execute("DELETE FROM analyses")
        conn.execute("DELETE FROM post_embeddings")
        conn.execute("DELETE FROM collections")
        conn.execute("DELETE FROM processing_queue")

        # Recreate the permanently-seeded collections (Watch Later, iPhone)
        now = datetime.utcnow().isoformat()
        conn.execute(
            "INSERT INTO collections (id, name, icon, post_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ('default_watch_later', 'Watch Later', 'time', '[]', now, now)
        )
        conn.execute(
            "INSERT INTO collections (id, name, icon, post_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ('iphone_shares', 'iPhone', '📱', '[]', now, now)
        )
        conn.commit()

        deleted_count = cur_posts.rowcount
        
        logger.warning(f"🗑️ Database was reset by a client. Deleted {deleted_count} posts.")
        
        return {
            "success": True,
            "deleted_count": deleted_count,
            "message": f"Database cleared. {deleted_count} posts deleted."
        }
    except Exception as e:
        logger.error(f"Error resetting database: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/export")
async def export_data(
    background_tasks: BackgroundTasks,
    token: str = Depends(verify_token),
    limit: int = Query(default=10000, ge=1, le=50000, description="Max posts to export"),
    offset: int = Query(default=0, ge=0, description="Offset for pagination"),
    format: str = Query(default="json", description="Export format: json or zip"),
    include_embeddings: bool = Query(default=True, description="Include each post's embedding vector"),
):
    """
    Export data as JSON or ZIP (posts, collections, settings).
    - Requires API authentication
    - Supports pagination with limit and offset
    - include_embeddings=false drops each post's `embedding` (~30 KB of JSON
      text per post, 90%+ of the payload) and adds a top-level
      `embeddings_fingerprint` instead; fetch the vectors from GET /embeddings.
      serendipid-web does this — a full-library export with embeddings grew
      past V8's max string length. Defaults to true so backups stay complete
      for /import.
    """
    import tempfile
    import os
    import httpx
    
    try:
        db = get_db()
        
        # Get posts with pagination using SQLite
        posts = db.get_all_posts(limit=limit, offset=offset)
        # Convert sqlite3.Row objects to fully mutable dictionaries
        posts_list = [dict(p) for p in posts]
        
        collections = _redact_collections(db.get_all_collections(), db)
        stats = db.get_stats()
        
        export_payload = {
            "version": "1.0",
            "exported_at": datetime.now().isoformat(),
            "posts": posts_list,
            "collections": collections,
            "stats": stats,
            # The owner's choices in the Creativity section. Its records can
            # be made again and are not part of the export.
            "creative": db.export_creative_choices(),
        }
        if not include_embeddings:
            for p in posts_list:
                p.pop("embedding", None)
            export_payload["embeddings_fingerprint"] = db.get_embeddings_fingerprint()
        
        if format.lower() == "zip":
            # Create a zip file on disk to avoid memory explosion
            tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
            zip_path = tmp.name
            tmp.close()
            
            async def download_image(client, sem, post_dict):
                url = post_dict.get('thumbnail_url') or post_dict.get('thumbnail')
                if not url:
                    return None
                    
                shortcode = post_dict.get('shortcode')
                if not shortcode: return None

                if url.startswith("/static/"):
                    local_path = url.replace("/static/", "", 1)
                    full_path = _STATIC_DIR / local_path
                    try:
                        if full_path.exists():
                            with open(full_path, "rb") as f:
                                return (local_path, f.read())
                    except Exception as e:
                        logger.error(f"Failed bundling local image {url}: {e}")
                    return None

                # Handle base64 encoded data URIs commonly saved by main.py
                if url.startswith("data:image/"):
                    try:
                        import base64
                        header, encoded = url.split(',', 1)
                        ext = "jpg"
                        if "png" in header.lower(): ext = "png"
                        elif "webp" in header.lower(): ext = "webp"
                        
                        img_data = base64.b64decode(encoded)
                        path_in_zip = f"thumbnails/{shortcode}.{ext}"
                        post_dict['thumbnail'] = f"/static/{path_in_zip}"
                        return (path_in_zip, img_data)
                    except Exception as e:
                        logger.error(f"Failed decoding base64 image for {shortcode}: {e}")
                        return None
                        
                ext = "jpg"
                if ".png" in url.lower(): ext = "png"
                elif ".webp" in url.lower(): ext = "webp"
                
                path_in_zip = f"thumbnails/{shortcode}.{ext}"
                try:
                    async with sem:
                        resp = await client.get(url, follow_redirects=True, timeout=12.0)
                        if resp.status_code == 200:
                            post_dict['thumbnail'] = f"/static/{path_in_zip}"
                            return (path_in_zip, resp.content)
                except Exception as e:
                    logger.warning(f"Failed to fetch thumbnail for {shortcode}: {e}")
                return None

            # Fetch all thumbnails concurrently in batches
            sem = asyncio.Semaphore(15)
            tasks = []
            async with httpx.AsyncClient(verify=False) as client:
                for post in export_payload["posts"]:
                    tasks.append(download_image(client, sem, post))
                
                downloaded_images = await asyncio.gather(*tasks)

            # Write everything to the zip sequentially to save RAM
            with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zip_file:
                # The export_payload now has updated 'thumbnail' fields pointing locally
                zip_file.writestr("serendipid_export.json", json.dumps(export_payload, default=str))
                for res in downloaded_images:
                    if res:
                        path_in_zip, content = res
                        zip_file.writestr(path_in_zip, content)
                        
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"serendipid_export_{timestamp}.zip"
            
            background_tasks.add_task(os.remove, zip_path)
            return FileResponse(zip_path, media_type="application/zip", filename=filename)
        
        # Default JSON response
        return export_payload
    except Exception as e:
        logger.error(f"Error exporting data: {e}")
        raise HTTPException(status_code=500, detail=str(e))
_INSTAGRAM_EXPORT_UPLOADS_DIR = BACKEND_DIR / "uploads"
_INSTAGRAM_EXPORT_LOG_MAX_CHARS = 50_000


class InstagramExportPreviewRequest(BaseModel):
    # Instagram's "Download Your Information" export root can be a list of
    # collections (the shape confirmed against a real saved_collections.json
    # — see extract_meta_label_values_shape()) or, for some other export
    # variants, a dict — see _known_shape_items()'s Shape A/B. Never assume dict.
    export_data: Any
    # Optional flat "every saved post, ungrouped" export (saved_posts.json-
    # shaped) — when given, the preview also reports how many of
    # export_data's posts already have a known real save date in it. Never
    # a source of URLs itself — see extract_post_timestamps().
    all_posts_data: Any = None


class KnownShortcodesRequest(BaseModel):
    shortcodes: List[str]


class InstagramExportJobCreate(BaseModel):
    export_data: Any
    all_posts_data: Any = None
    mode: str = "regular"  # "regular" | "by_collection"
    priority_folder: Optional[str] = None
    # Off by default — see scripts/import_saved_instagram.py's
    # --reverse-collections docstring: purely a processing-order preference
    # now that real save dates come from all_posts_data, not a correctness
    # requirement.
    reverse_collections: bool = False


def _write_temp_json(data) -> Path:
    import tempfile
    with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False, encoding="utf-8") as tmp:
        json.dump(data, tmp)
        return Path(tmp.name)


def _validate_instagram_export_shapes(export_data, all_posts_data) -> None:
    """Structural validation, independent of the client — Pydantic's `Any`
    on export_data/all_posts_data only guarantees "valid JSON", not "the
    right shape". Raises HTTPException(400) with a specific, actionable
    message rather than silently writing garbage to disk and letting the
    import script discover the problem (or, worse, quietly find nothing
    and produce a no-op-looking run). Shared by both POST
    /instagram-export/preview and POST /instagram-export/jobs so neither
    route can be reached with an unvalidated file — including a direct API
    call that bypasses serendipid-web's own (also real, not just
    client-side) checks in its Next.js route handlers.
    """
    if not _ig_import.looks_like_collections_export(export_data):
        raise HTTPException(
            status_code=400,
            detail="That file doesn't look like an Instagram \"by collection\" export — expected "
                   "a JSON list of collections, each with a Name and a list of saved posts.",
        )
    if all_posts_data is not None and not _ig_import.looks_like_all_posts_export(all_posts_data):
        raise HTTPException(
            status_code=400,
            detail="That all-posts file doesn't look like an Instagram \"all posts\" export — "
                   "expected a flat JSON list of individually-saved posts, each with a URL and a "
                   "save timestamp.",
        )


def _instagram_export_preview(export_data, all_posts_data=None) -> dict:
    """Parse export_data the same way parse_export() would, without writing
    a permanent file — used by POST /instagram-export/preview so the web UI
    can sanity-check category counts before committing to an hours-long
    import job. When all_posts_data is also given, additionally reports how
    many of export_data's posts already have a known real save date in it."""
    tmp_path = _write_temp_json(export_data)
    try:
        records = _ig_import.parse_export(tmp_path)
    finally:
        tmp_path.unlink(missing_ok=True)

    url_to_folders = _ig_import.group_by_url(records)
    folder_counts: Dict[str, int] = {}
    for folders in url_to_folders.values():
        for f in folders:
            folder_counts[f] = folder_counts.get(f, 0) + 1

    categories = [
        {"name": folder, "count": count}
        for folder, count in sorted(folder_counts.items(), key=lambda kv: -kv[1])
    ]
    result = {
        "categories": categories,
        "total_raw_entries": len(records),
        "total_unique_posts": len(url_to_folders),
    }

    if all_posts_data is not None:
        posts_tmp_path = _write_temp_json(all_posts_data)
        try:
            shortcode_ts = _ig_import.extract_post_timestamps(posts_tmp_path)
        finally:
            posts_tmp_path.unlink(missing_ok=True)
        known = sum(
            1 for url in url_to_folders
            if (code := _ig_import.shortcode_for(url)) and code in shortcode_ts
        )
        result["posts_with_known_date"] = known

    # How much of this export is actually new work: posts already in the
    # library are answered from cache and deleted ones are refused, so only
    # the rest get downloaded and analyzed.
    codes = {code for url in url_to_folders if (code := _ig_import.shortcode_for(url))}
    saved, deleted = get_db().get_known_shortcodes(codes)
    result["posts_already_saved"] = len(saved)
    result["posts_deleted"] = len(deleted)
    result["posts_to_import"] = len(url_to_folders) - len(saved) - len(deleted)

    return result


def _run_instagram_export_job(
    job_id: str, json_path: Path, all_posts_json_path: Optional[Path], mode: str,
    priority_folder: Optional[str], reverse_collections: bool,
):
    """Spawns import_saved_instagram.py (or its _by_collection sibling) as a
    subprocess and streams its output into import_jobs.log_tail — same
    Popen shape as the /analyze inline subprocess spawn above, but run from
    a plain background thread (not asyncio.to_thread) since a full import
    can take hours, far past what's reasonable to hold a request thread
    open for. Started by POST /instagram-export/jobs, below.
    """
    db = get_db()
    script_name = (
        "import_saved_instagram_by_collection.py" if mode == "by_collection"
        else "import_saved_instagram.py"
    )
    cmd = [
        sys.executable, script_name, str(json_path),
        "--server-url", f"http://localhost:{API_SELF_PORT}",
        "--reverse-collections" if reverse_collections else "--no-reverse-collections",
    ]
    if mode == "by_collection" and priority_folder:
        cmd += ["--priority-folder", priority_folder]
    if all_posts_json_path:
        cmd += ["--all-posts-file", str(all_posts_json_path)]

    log_lines: List[str] = []

    def _persist_log():
        db.update_import_job(job_id, log_tail="".join(log_lines)[-_INSTAGRAM_EXPORT_LOG_MAX_CHARS:])

    try:
        proc = subprocess.Popen(
            cmd, cwd=str(_INSTAGRAM_EXPORT_SCRIPTS_DIR),
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, encoding="utf-8", errors="replace",
            # PYTHONUNBUFFERED=1 is required here: without it, a child
            # Python process whose stdout is a pipe (not a TTY)
            # block-buffers, so the script's print() progress lines
            # wouldn't reach log_tail until the buffer filled or the
            # process exited — see _run_rescan_subprocess()'s docstring
            # above for the same issue.
            env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
            bufsize=1,
        )
        last_persist = time.time()
        for line in proc.stdout:
            log_lines.append(line)
            if time.time() - last_persist > 2:
                _persist_log()
                last_persist = time.time()
        proc.wait()
        _persist_log()

        now = datetime.utcnow().isoformat()
        if proc.returncode == 0:
            db.update_import_job(job_id, status="complete", finished_at=now)
        else:
            db.update_import_job(
                job_id, status="failed", finished_at=now,
                error=f"Script exited with code {proc.returncode}",
            )
    except Exception as e:
        logger.error(f"Instagram export job {job_id} failed to run: {e}")
        db.update_import_job(
            job_id, status="failed", finished_at=datetime.utcnow().isoformat(), error=str(e),
        )


@router.post("/instagram-export/preview")
async def preview_instagram_export(req: InstagramExportPreviewRequest, token: str = Depends(verify_token)):
    """
    Parse an uploaded Instagram "Download Your Information" export and
    return per-category post counts, without starting an import — lets
    serendipid-web's /import page show a sanity check (and populate the
    priority-folder dropdown for by-collection mode) before committing to a
    run that can take hours.

    Requires API authentication.
    """
    try:
        _validate_instagram_export_shapes(req.export_data, req.all_posts_data)
        preview = await asyncio.to_thread(_instagram_export_preview, req.export_data, req.all_posts_data)
        return {"success": True, **preview, "default_priority_folder": app_config.priority_folder()}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not parse export: {e}")


@router.post("/instagram-export/known")
async def known_instagram_shortcodes(req: KnownShortcodesRequest, token: str = Depends(verify_token)):
    """
    Which of the given shortcodes are already in the library (`saved`) or were
    deleted by the user (`deleted`). The import scripts call this once before
    their loop so progress counts only the posts that still need analyzing.

    Requires API authentication.
    """
    saved, deleted = await asyncio.to_thread(get_db().get_known_shortcodes, req.shortcodes)
    return {"success": True, "saved": sorted(saved), "deleted": sorted(deleted)}


@router.post("/instagram-export/jobs")
async def create_instagram_export_job(req: InstagramExportJobCreate, token: str = Depends(verify_token)):
    """
    Kick off a background run of import_saved_instagram.py (mode=regular) or
    import_saved_instagram_by_collection.py (mode=by_collection, using
    priority_folder) against an uploaded export. Returns IMMEDIATELY with
    the created (status='running') job — the script runs for potentially
    hours (deliberately rate-limited, one /analyze call at a time), so this
    never blocks the request thread. Poll GET /instagram-export/jobs/{id}
    for status and a rolling log tail.

    Only one job may run at a time (409 otherwise) — both scripts share the
    same resumable scripts/import_state.json, which isn't safe for
    concurrent writers.

    Requires API authentication.
    """
    if req.mode not in {"regular", "by_collection"}:
        raise HTTPException(status_code=400, detail="mode must be 'regular' or 'by_collection'.")

    _validate_instagram_export_shapes(req.export_data, req.all_posts_data)

    db = get_db()
    for job in db.list_import_jobs(limit=5):
        if job["status"] == "running":
            raise HTTPException(status_code=409, detail="An import job is already running.")

    job_id = uuid.uuid4().hex
    _INSTAGRAM_EXPORT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    json_path = _INSTAGRAM_EXPORT_UPLOADS_DIR / f"{job_id}.json"
    json_path.write_text(json.dumps(req.export_data), encoding="utf-8")

    all_posts_json_path: Optional[Path] = None
    if req.all_posts_data is not None:
        all_posts_json_path = _INSTAGRAM_EXPORT_UPLOADS_DIR / f"{job_id}_posts.json"
        all_posts_json_path.write_text(json.dumps(req.all_posts_data), encoding="utf-8")

    job = db.create_import_job(
        job_id, req.mode, req.priority_folder, req.reverse_collections, json_path.name,
    )
    if not job:
        raise HTTPException(status_code=500, detail="Could not create the import job.")

    threading.Thread(
        target=_run_instagram_export_job,
        args=(job_id, json_path, all_posts_json_path, req.mode, req.priority_folder, req.reverse_collections),
        daemon=True,
    ).start()

    return {"success": True, "data": job}


@router.get("/instagram-export/jobs")
async def list_instagram_export_jobs(token: str = Depends(verify_token)):
    """
    List recent Instagram-export import jobs, newest first.

    Requires API authentication.
    """
    db = get_db()
    jobs = db.list_import_jobs(limit=20)
    return {"success": True, "count": len(jobs), "data": jobs}


@router.get("/instagram-export/jobs/{job_id}")
async def get_instagram_export_job(job_id: str, token: str = Depends(verify_token)):
    """
    Poll a single Instagram-export import job's status and log tail.

    Requires API authentication.
    """
    db = get_db()
    job = db.get_import_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Import job not found.")
    return {"success": True, "data": job}


@router.post("/import")
async def import_data(
    data: dict,
    token: str = Depends(verify_token),
    mode: str = Query(default="merge", description="merge or replace")
):
    """
    Import data from JSON.
    - Requires API authentication
    - mode=merge: Add to existing data (skip duplicates by shortcode)
    - mode=replace: Replace all data (will clear database first)
    """
    return await _process_import_data(data, mode)
@router.post("/import/file")
async def import_data_file(
    file: UploadFile = File(...),
    token: str = Depends(verify_token),
    mode: str = Query(default="merge", description="merge or replace")
):
    """
    Import data from a ZIP or JSON file.
    - Requires API authentication
    - mode=merge or replace
    - Extracts thumbnails from ZIP archive if present
    """
    try:
        content = await file.read()
        
        # Check if it's a ZIP file
        if file.filename.endswith('.zip') or file.content_type == 'application/zip' or content.startswith(b'PK'):
            try:
                with zipfile.ZipFile(io.BytesIO(content)) as z:
                    # Look for serendipid_export.json or any json file
                    json_files = [name for name in z.namelist() if name.endswith('.json')]
                    
                    if not json_files:
                        raise HTTPException(status_code=400, detail="No JSON file found in the ZIP archive")
                    
                    # Prefer serendipid_export.json if it exists
                    target_file = "serendipid_export.json" if "serendipid_export.json" in json_files else json_files[0]
                    
                    with z.open(target_file) as f:
                        data = json.load(f)
                    
                    # Extract any custom image thumbnails from /thumbnails directory to the static folder mapped statically
                    thumbnails_dir = _STATIC_DIR / "thumbnails"
                    thumbnails_dir.mkdir(parents=True, exist_ok=True)
                    
                    for name in z.namelist():
                        if name.startswith("thumbnails/") and not name.endswith("/"):
                            img_filename = name.split("/")[-1]
                            with z.open(name) as zf, open(thumbnails_dir / img_filename, "wb") as out_f:
                                out_f.write(zf.read())
                                
            except zipfile.BadZipFile:
                raise HTTPException(status_code=400, detail="Invalid ZIP file")
        else:
            # Assume it's a direct JSON file
            try:
                data = json.loads(content.decode('utf-8'))
            except json.JSONDecodeError:
                raise HTTPException(status_code=400, detail="Invalid JSON file")
                
        return await _process_import_data(data, mode)
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error processing import file: {e}")
        raise HTTPException(status_code=500, detail=f"Error processing file: {str(e)}")

async def _process_import_data(data: dict, mode: str):
    try:
        # Validate input data structure
        if mode not in {"merge", "replace"}:
            raise HTTPException(status_code=400, detail="Invalid import mode. Use 'merge' or 'replace'.")

        try:
            validated = ImportData.model_validate(data)
        except ValidationError as e:
            raise HTTPException(status_code=400, detail=f"Not a Serendipid export: {e.errors()[:3]}")

        db = get_db()

        imported_posts = 0
        skipped_posts = 0

        # mode=replace used to DELETE every post, collection and queue row
        # up front and commit before inserting anything, so a failure partway
        # through (a malformed post, a crash, a full disk) left an emptied
        # library. Now everything in the file is upserted first and whatever
        # the file doesn't contain is removed only at the very end — a failed
        # import leaves a superset of the old data, never less.
        replacing = mode == "replace"
        if replacing:
            logger.warning("Import mode=replace: existing rows not present in the file are removed after the import succeeds")

        # Import posts - validate and filter allowed fields
        posts = validated.posts or []
        imported_shortcodes = set()
        for post in posts:
            shortcode = post.get("shortcode")
            if not shortcode:
                continue

            # Filter to only allowed fields (prevent arbitrary field injection)
            filtered_post = {k: v for k, v in post.items() if k in ALLOWED_POST_FIELDS}

            # Check if exists (for merge mode)
            existing = db.check_cache(shortcode)
            if existing and mode == "merge":
                skipped_posts += 1
                continue

            # /export writes the embedding as stored (a JSON string);
            # save_analysis() wants the vector itself.
            embedding = filtered_post.get("embedding")
            if isinstance(embedding, str):
                try:
                    embedding = json.loads(embedding) if embedding else None
                except json.JSONDecodeError:
                    embedding = None
            if not isinstance(embedding, list):
                embedding = None

            saved = db.save_analysis(
                shortcode=shortcode,
                url=filtered_post.get("url", ""),
                username=filtered_post.get("username", ""),
                title=filtered_post.get("title", ""),
                summary=filtered_post.get("summary", ""),
                tags=filtered_post.get("tags", []),
                music=filtered_post.get("music", ""),
                category=filtered_post.get("category", "other"),
                language=filtered_post.get("language", ""),
                media_files=filtered_post.get("media_files", []),
                visual_analysis=filtered_post.get("visual_analysis", ""),
                audio_transcription=filtered_post.get("audio_transcription", ""),
                text_analysis=filtered_post.get("text_analysis", ""),
                likes=filtered_post.get("likes", 0),
                post_date=filtered_post.get("post_date"),
                content_type=filtered_post.get("content_type", "instagram"),
                thumbnail=filtered_post.get("thumbnail", ""),
                source_hashtags=filtered_post.get("source_hashtags"),
                embedding=embedding,
                importance=filtered_post.get("importance"),
                importance_reason=filtered_post.get("importance_reason"),
                model_used=filtered_post.get("model_used"),
                transcription_backend=filtered_post.get("transcription_backend"),
                caption=filtered_post.get("caption"),
                date_saved=filtered_post.get("date_saved"),
                # Preserve the imported post's own version rather than
                # stamping it current — a restored backup wasn't actually
                # re-run through today's pipeline.
                analysis_version=filtered_post.get("analysis_version", 0),
            )
            if not saved:
                raise RuntimeError(f"Could not save post {shortcode} — import stopped, nothing was removed.")
            # The columns save_analysis() never writes: the original
            # analysis timestamps, the user's own ratings and the eloquence
            # verdict. Without these a restore reordered the whole feed by
            # import time and dropped every rating.
            db.restore_post_extras(shortcode, filtered_post)
            imported_shortcodes.add(shortcode)
            imported_posts += 1

        # Import collections - validate and filter allowed fields
        collections = validated.collections or []
        imported_collections = 0
        imported_collection_ids = set()
        for coll in collections:
            coll_id = coll.get("id")
            if not coll_id:
                continue

            post_ids = coll.get("post_ids")
            if post_ids is None:
                post_ids = coll.get("postIds", [])

            db.upsert_collection(
                collection_id=coll_id,
                name=coll.get("name", "Untitled"),
                icon=coll.get("icon", "folder"),
                post_ids=_preserve_hidden_members(db, coll_id, post_ids if isinstance(post_ids, list) else []),
                created_at=coll.get("created_at") or coll.get("createdAt"),
                updated_at=coll.get("updated_at") or coll.get("updatedAt"),
            )
            imported_collections += 1
            imported_collection_ids.add(coll_id)

        if validated.creative:
            db.import_creative_choices(validated.creative.model_dump())

        if replacing:
            removed = db.prune_after_replace_import(imported_shortcodes, imported_collection_ids)
            logger.warning(f"Import mode=replace: removed {removed['posts']} post(s) and "
                           f"{removed['collections']} collection(s) that were not in the file")

        logger.info(f"📥 Import complete: {imported_posts} posts, {skipped_posts} skipped, {imported_collections} collections")

        return {
            "success": True,
            "imported_posts": imported_posts,
            "skipped_posts": skipped_posts,
            "imported_collections": imported_collections,
            "mode": mode
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error importing data: {e}")
        raise HTTPException(status_code=500, detail=str(e))
