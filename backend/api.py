"""
Serendipid API — the FastAPI app.

This module only assembles the app: lifespan (startup maintenance, batch
checks, the queue worker), CORS and security headers, and the routers.

  routes/<group>.py  the route handlers, one module per route group
  api_common.py      state and helpers shared between them (access token,
                     database handle, analysis queue)

Run with `python api.py` or `uvicorn api:app`.
"""

# api_common first: it loads backend/.env before any module that reads
# environment variables at import time (core.database, core.model_router).
from api_common import (
    API_SELF_PORT,
    logger,
    _run_startup_maintenance,
    _start_background_work,
)
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import asyncio
import sys
import os
from contextlib import asynccontextmanager
from core import sensitive
from core.run_logs import start_file_logging
from routes import ROUTERS
# Re-exported: tests/test_access_token.py (and anything else that treated
# api.py as the whole backend) imports these from here.
from api_common import API_TOKEN, generate_api_token  # noqa: F401


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    """Startup work that must happen exactly once per running server:
    queue recovery, stale-job cleanup, the three batch checks and the queue
    worker. See _run_startup_maintenance() / _start_background_work()."""
    start_file_logging()
    await asyncio.to_thread(_run_startup_maintenance)
    _start_background_work()
    yield


# Initialize FastAPI app
app = FastAPI(
    title="Serendipid",
    description="AI-powered Instagram content analysis with caching",
    version="1.03",
    lifespan=_lifespan,
)

# CORS configuration

# Get allowed origins from environment variable or allow all for development
allowed_origins_env = os.getenv('ALLOWED_ORIGINS', '')
if allowed_origins_env:
    allowed_origins = [origin.strip() for origin in allowed_origins_env.split(',')]
else:
    # Development: allow all origins so phones on same WiFi can connect
    allowed_origins = ["*"]

# Any exception a route doesn't handle itself becomes a JSON 500 carrying its
# message. Route handlers used to each end in an identical
# `except Exception as e: raise HTTPException(status_code=500, detail=str(e))`
# block (about 45 copies); this is that block, once. HTTPException never
# reaches here — FastAPI turns those into responses inside the router.
# Registered before the CORS middleware so it sits inside it and the 500
# still gets CORS headers.
@app.middleware("http")
async def unhandled_errors_as_json(request: Request, call_next):
    try:
        return await call_next(request)
    except Exception as e:
        logger.exception("Unhandled error in %s %s", request.method, request.url.path)
        return JSONResponse(status_code=500, content={"detail": str(e)})


app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False if allowed_origins == ["*"] else True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-API-Key"],
)

# Security headers middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    # CSP - adjust based on your needs
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'"
    return response


# Routes live in routes/<group>.py; shared state in api_common.py.
for _router in ROUTERS:
    app.include_router(_router)


if __name__ == "__main__":
    import uvicorn
    if sensitive.enable_from_argv(sys.argv):
        print("👁  --show-sensitive: sensitive-folder posts are visible to clients")
    from core.model_router import preferred_provider_from_argv
    try:
        if prefer := preferred_provider_from_argv(sys.argv):
            print(f"⭐ --prefer: {prefer} models will be tried first")
    except ValueError as e:
        sys.exit(str(e))
    print("🚀 Starting Serendipid API...")
    print(f"📖 API Docs: http://localhost:{API_SELF_PORT}/docs")
    print(f"🔍 Interactive: http://localhost:{API_SELF_PORT}/redoc")
    uvicorn.run("api:app", host="0.0.0.0", port=API_SELF_PORT, reload=False)
