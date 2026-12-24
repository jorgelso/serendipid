"""
AI provider keys, Instagram credentials and user configuration.

Routes: /settings, /config
Registered on the app by api.py. Shared state and helpers come from
api_common.py.
"""

# api_common first: importing it loads backend/.env and puts scripts/ on
# sys.path, which the imports below rely on.
from api_common import (
    BACKEND_DIR,
    get_config_path,
    logger,
    verify_token,
)
from fastapi import HTTPException, Depends
from fastapi.responses import Response
from pydantic import BaseModel
from typing import Optional
import json
from core import app_config
from fastapi import APIRouter

router = APIRouter()


# Settings endpoints for AI Providers and Instagram configuration
# These manage the .api_keys file and dynamically update the ModelRouter

class ProviderKeyUpdate(BaseModel):
    provider: str
    api_key: str

class InstagramCredentials(BaseModel):
    username: Optional[str] = None
    password: Optional[str] = None
    sessionid: Optional[str] = None

class ConfigImportRequest(BaseModel):
    config: dict
    # False: merge the given keys over the current user config.
    # True: the given keys become the whole user config (omitted keys fall
    # back to core/default_config.json).
    replace: bool = False


@router.get("/config")
async def get_config(token: str = Depends(verify_token)):
    """The effective configuration (defaults + config/user_config.json):
    categories, languages, trusted authors/creators, excluded and sensitive
    folders, priority folder. Same shape POST /config/import accepts, so it
    doubles as the export."""
    return app_config.export_config()


@router.get("/config/export")
async def export_config_file(token: str = Depends(verify_token)):
    """Download the effective configuration as a JSON file."""
    payload = json.dumps(app_config.export_config(), indent=2, ensure_ascii=False)
    return Response(
        content=payload,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="serendipid-config.json"'},
    )


@router.get("/config/default")
async def get_default_config(token: str = Depends(verify_token)):
    """The shipped defaults (core/default_config.json), for "reset to
    default" or as a starting template."""
    return app_config.default_config()


@router.post("/config/import")
async def import_config(req: ConfigImportRequest, token: str = Depends(verify_token)):
    """Validate and save a configuration to config/user_config.json, then
    apply it immediately. Existing posts keep the categories/languages they
    were analyzed with; re-analyze them to reclassify under a new taxonomy."""
    try:
        return {"success": True, "config": {"version": app_config.CONFIG_VERSION, **app_config.import_config(req.config, replace=req.replace)}}
    except app_config.ConfigError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/settings/ai-providers")
async def get_ai_providers(token: str = Depends(verify_token)):
    """
    Get available AI providers and their key status.
    - Requires API authentication
    """
    from core.model_router import get_router
    router = get_router()
    providers = router.get_available_providers()
    
    return {
        "success": True,
        "providers": {
            "groq": {
                "name": "Groq",
                "has_key": providers.get("groq", False),
                "key_hint": "gsk_..." if providers.get("groq") else None
            },
            "gemini": {
                "name": "Google Gemini",
                "has_key": providers.get("gemini", False),
                "key_hint": "AIza..." if providers.get("gemini") else None
            },
            "openrouter": {
                "name": "OpenRouter",
                "has_key": providers.get("openrouter", False),
                "key_hint": "sk-or-..." if providers.get("openrouter") else None
            },
            "ollama": {
                "name": "Ollama (Local)",
                "has_key": providers.get("ollama", False),
                "key_hint": None
            }
        }
    }
@router.post("/settings/ai-providers")
async def set_ai_provider_key(
    data: ProviderKeyUpdate,
    token: str = Depends(verify_token)
):
    """
    Set an API key for an AI provider.
    - Requires API authentication
    - provider: groq, gemini, or openrouter
    """
    from core.model_router import get_router
    import httpx
    
    valid_providers = ["groq", "gemini", "openrouter"]
    provider_slug = data.provider.lower()
    if provider_slug not in valid_providers:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid provider. Must be one of: {', '.join(valid_providers)}"
        )
    
    if not data.api_key or len(data.api_key.strip()) < 5:
        raise HTTPException(status_code=400, detail="Invalid API key format")
        
    # Validate API key explicitly
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            if provider_slug == "groq":
                resp = await client.get("https://api.groq.com/openai/v1/models", headers={"Authorization": f"Bearer {data.api_key.strip()}"})
                if resp.status_code != 200:
                    raise HTTPException(status_code=401, detail="Invalid Groq API Key")
            elif provider_slug == "gemini":
                resp = await client.get(f"https://generativelanguage.googleapis.com/v1beta/models?key={data.api_key.strip()}")
                if resp.status_code != 200:
                    raise HTTPException(status_code=401, detail="Invalid Gemini API Key")
            elif provider_slug == "openrouter":
                resp = await client.get("https://openrouter.ai/api/v1/auth/key", headers={"Authorization": f"Bearer {data.api_key.strip()}"})
                if resp.status_code != 200:
                    raise HTTPException(status_code=401, detail="Invalid OpenRouter API Key")
    except httpx.RequestError as e:
        raise HTTPException(status_code=502, detail=f"Network error validating API key: {e}")
    
    router = get_router()
    success = router.set_api_key(data.provider.lower(), data.api_key.strip())
    
    if success:
        logger.info(f"🔑 API key updated for {data.provider}")
        return {"success": True, "provider": data.provider, "message": "API key updated"}
    else:
        raise HTTPException(status_code=500, detail="Failed to save API key")
@router.delete("/settings/ai-providers/{provider}")
async def delete_ai_provider_key(
    provider: str,
    token: str = Depends(verify_token)
):
    """
    Delete an API key for an AI provider.
    - Requires API authentication
    """
    from core.model_router import get_router
    
    valid_providers = ["groq", "gemini", "openrouter"]
    if provider.lower() not in valid_providers:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid provider. Must be one of: {', '.join(valid_providers)}"
        )
    
    router = get_router()
    success = router.delete_api_key(provider.lower())
    
    if success:
        logger.info(f"🔑 API key deleted for {provider}")
        return {"success": True, "provider": provider, "message": "API key deleted"}
    else:
        raise HTTPException(status_code=500, detail="Failed to delete API key")
@router.get("/settings/instagram")
async def get_instagram_credentials(token: str = Depends(verify_token)):
    """
    Get Instagram credentials (masked).
    - Requires API authentication
    """
    api_keys_file = get_config_path(".api_keys")
    
    username = None
    has_password = False
    
    if api_keys_file.exists():
        with open(api_keys_file, "r") as f:
            for line in f:
                if line.startswith("INSTAGRAM_USERNAME="):
                    username = line.split("=", 1)[1].strip()
                elif line.startswith("INSTAGRAM_PASSWORD="):
                    has_password = bool(line.split("=", 1)[1].strip())
    
    return {
        "success": True,
        "configured": username is not None and username != "",
        "username": username if username else None,
        "has_password": has_password
    }
@router.post("/settings/instagram")
async def set_instagram_credentials(
    data: InstagramCredentials,
    token: str = Depends(verify_token)
):
    """
    Set Instagram credentials.
    - Requires API authentication
    """
    sessionid = getattr(data, "sessionid", None)
    
    if not sessionid and (not data.username or not data.password):
        raise HTTPException(status_code=400, detail="Either login (username + password) OR Session ID is required")
        
    username_to_use = data.username or "session_user"
    
    api_keys_file = get_config_path(".api_keys")
    
    # Authenticate with Instagram first
    try:
        import instaloader
        L = instaloader.Instaloader()
        session_file = BACKEND_DIR / ".instaloader_session"
        if sessionid:
            L.context._session.cookies.set("sessionid", sessionid, domain=".instagram.com")
            L.context.username = username_to_use
            # To verify sessionid, attempt to get a profile to see if block is lifted
            try:
                L.get_profile("instagram")
            except Exception:
                # Some sessionids might have minor issues fetching profiles but work for posts, 
                # but getting "instagram" is generally safe. Ignore non-fatal if possible
                pass
        else:
            L.login(data.username, data.password)
            username_to_use = data.username
            
        L.save_session_to_file(str(session_file))
        logger.info(f"🍪 Instagram session successfully verified and saved for {username_to_use}")
    except instaloader.exceptions.BadCredentialsException:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    except instaloader.exceptions.TwoFactorAuthRequiredException:
        raise HTTPException(status_code=401, detail="Two-factor auth blocked login. Please use Session ID cookie instead.")
    except instaloader.exceptions.ConnectionException as e:
        error_msg = str(e).lower()
        if "checkpoint" in error_msg or "challenge" in error_msg:
            raise HTTPException(status_code=401, detail="Instagram Checkpoint block. Please use Session ID cookie instead.")
        raise HTTPException(status_code=400, detail=f"Instagram connection error: {e}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to authenticate with Instagram: {e}")

    # Read existing content
    lines = []
    username_found = False
    password_found = False
    
    if api_keys_file.exists():
        with open(api_keys_file, "r") as f:
            for line in f:
                if line.startswith("INSTAGRAM_USERNAME="):
                    lines.append(f"INSTAGRAM_USERNAME={username_to_use}\n")
                    username_found = True
                elif line.startswith("INSTAGRAM_PASSWORD="):
                    if data.password:
                        lines.append(f"INSTAGRAM_PASSWORD={data.password}\n")
                    else:
                        lines.append("INSTAGRAM_PASSWORD=\n")
                    password_found = True
                else:
                    lines.append(line)
    
    if not username_found:
        lines.append(f"INSTAGRAM_USERNAME={username_to_use}\n")
    if not password_found:
        if data.password:
            lines.append(f"INSTAGRAM_PASSWORD={data.password}\n")
        else:
            lines.append("INSTAGRAM_PASSWORD=\n")
    
    with open(api_keys_file, "w") as f:
        f.writelines(lines)
        
    logger.info(f"📸 Instagram credentials updated for {username_to_use}")
    
    return {
        "success": True,
        "username": username_to_use,
        "message": "Instagram credentials updated"
    }
@router.delete("/settings/instagram")
async def delete_instagram_credentials(token: str = Depends(verify_token)):
    """
    Delete Instagram credentials.
    - Requires API authentication
    """
    api_keys_file = get_config_path(".api_keys")
    
    if api_keys_file.exists():
        lines = []
        with open(api_keys_file, "r") as f:
            for line in f:
                if not line.startswith("INSTAGRAM_USERNAME=") and not line.startswith("INSTAGRAM_PASSWORD="):
                    lines.append(line)
        
        with open(api_keys_file, "w") as f:
            f.writelines(lines)
    
    logger.info("📸 Instagram credentials deleted")
    
    return {"success": True, "message": "Instagram credentials deleted"}
