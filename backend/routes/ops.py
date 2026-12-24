"""
Liveness, status and file serving.

Routes: /, /ping, /status, /health, /connect, /connect-info, /favicon.ico, /static, /media
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    API_SELF_PORT,
    _STATIC_DIR,
    current_api_token,
    get_config_path,
    verify_token,
)
from fastapi import HTTPException, Depends, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import Optional
from datetime import datetime
import ipaddress
from pathlib import Path
from core.database import get_db
from core.media_store import MEDIA_DIR
from fastapi import APIRouter

router = APIRouter()


def _serve_file_under(root: Path, file_path: str) -> FileResponse:
    """FileResponse for root/file_path, refusing anything that resolves
    outside root. FileResponse handles Range requests (video seeking) and
    ETag/Last-Modified."""
    root_resolved = root.resolve()
    target = (root_resolved / file_path).resolve()
    if not target.is_relative_to(root_resolved) or not target.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(target, headers={"Cache-Control": "private, max-age=86400"})


# Generated thumbnails and permanently-relocated post media (see
# core/media_store.py). Both require the access token like every other data
# route; the web app proxies them (serendipid-web/src/app/api/media,
# .../backend-static) so browsers never need the token or direct access to
# this server.
@router.get("/static/{file_path:path}", include_in_schema=False)
async def serve_static(file_path: str, token: str = Depends(verify_token)):
    return _serve_file_under(_STATIC_DIR, file_path)


@router.get("/media/{file_path:path}", include_in_schema=False)
async def serve_media(file_path: str, token: str = Depends(verify_token)):
    return _serve_file_under(MEDIA_DIR, file_path)


@router.get("/favicon.ico", include_in_schema=False)
async def favicon():
    ico = _STATIC_DIR / "favicon.ico"
    if ico.exists():
        return FileResponse(str(ico), media_type="image/x-icon")
    from fastapi.responses import Response
    return Response(status_code=204)


# API Endpoints

@router.get("/")
async def root():
    """API information and health check (no authentication required)"""
    
    backend_id = "unknown"
    backend_id_path = get_config_path("backend_id.txt")
    if backend_id_path.exists():
        backend_id = backend_id_path.read_text().strip()
    
    return {
        "backendId": backend_id,

        "name": "Serendipid Instagram Analyzer API",
        "version": "1.03",
        "status": "operational",
        "authentication": "Required - Use Access Token with X-API-Key header",
        "message": "Run start.py on the server and use the token from token.txt.",
        "endpoints": {
            "POST /analyze": "Analyze content (requires auth)",
            "GET /caption": "Get post caption quickly (requires auth)",
            "GET /cache/{shortcode}": "Check cache (requires auth)",
            "GET /recent": "Get recent analyses (requires auth)",
            "GET /stats": "Database statistics (requires auth)",
            "GET /category/{category}": "Get by category (requires auth)",
            "GET /search": "Search by tags (requires auth)"
        }
    }


@router.get("/ping")
async def ping():
    """Ultra-lightweight liveness check — no DB, no auth, instant response."""
    return {"status": "ok", "timestamp": datetime.now().isoformat()}


@router.get("/status")
async def status():
    """
    Server status check - no auth required.
    """
    return {
        "status": "online",
        "version": "2.0.0",
        "message": "Server is running. Configure app with server URL and Access Token from token.txt."
    }


# Headers a reverse proxy or tunnel (ngrok, Cloudflare, nginx) adds. A
# request carrying any of them came from somewhere else even if the direct
# peer is localhost, so /connect-info refuses it.
_FORWARDING_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "cf-connecting-ip")


def _host_is_ip_or_localhost(host_header: str) -> bool:
    """The Host header's hostname is an IP literal or localhost. Blocks DNS
    rebinding, where an attacker's domain is re-pointed at this machine and
    the browser still sends the attacker's hostname."""
    host = host_header.strip().lower()
    if host.startswith("["):
        host = host[1:host.find("]")] if "]" in host else host
    elif host.count(":") == 1:
        host = host.rsplit(":", 1)[0]
    if host == "localhost":
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _is_local_network_request(request: Request) -> bool:
    """True only for a direct (unproxied) request from a loopback or private
    (LAN) address, made by a native client rather than a web page. Browsers
    always send Origin on cross-origin requests, so refusing it stops a page
    on the same network from reading the token through the open CORS policy;
    the Host check stops DNS rebinding."""
    if any(h in request.headers for h in _FORWARDING_HEADERS):
        return False
    if "origin" in request.headers:
        return False
    if not _host_is_ip_or_localhost(request.headers.get("host", "")):
        return False
    host = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_loopback or ip.is_private or ip.is_link_local


@router.get("/connect-info")
async def connect_info(request: Request):
    """
    Connection details (URL + access token) for QR-code pairing of the mobile
    app. No auth, so it only answers direct requests from the local network
    (loopback/private addresses, no proxy or tunnel headers); everything else
    gets 403 and must be configured with the token by hand.
    """
    if not _is_local_network_request(request):
        raise HTTPException(status_code=403, detail="Pairing is only available from the local network.")

    base_url = f"{request.url.scheme}://{request.headers.get('host', f'localhost:{API_SELF_PORT}')}"
    return {
        "url": base_url,
        "token": current_api_token(),
        "version": "2.0.0",
        "name": "Serendipid"
    }


class ConnectRequest(BaseModel):
    """Request model for deprecated /connect endpoint."""
    api_key: Optional[str] = None


@router.post("/connect")
async def connect(request: ConnectRequest):
    """
    Deprecated endpoint kept for backward compatibility.
    Use direct Server URL + API key configuration in app settings.
    """
    raise HTTPException(
        status_code=410,
        detail="Deprecated. Configure Server URL and Access Token directly in app Settings."
    )


@router.get("/health")
async def health_check(token: str = Depends(verify_token)):
    """API health check with database connectivity test (requires auth)"""
    try:
        db = get_db()
        stats = db.get_stats()
        
        return {
            "status": "healthy",
            "database": "connected",
            "documents": stats.get('document_count', 0),
            "timestamp": datetime.now().isoformat()
        }
        
    except Exception as e:
        return {
            "status": "unhealthy",
            "database": "disconnected",
            "error": str(e),
            "timestamp": datetime.now().isoformat()
        }
