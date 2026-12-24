"""
Failure handling shared by the router: classifying a provider exception
(rate limit / auth / network / other) and the cross-process lock around
model_rankings.json.

Import from core.model_router, which re-exports everything here.
"""

from typing import Any
from core.router.registry import RANKINGS_FILE

class EmptyModelResponse(Exception):
    """A provider answered successfully but with no text."""


# Returned by a _run_ranked() dispatch function for a provider the task
# doesn't use.
_SKIP = object()

# Stop walking the ranked list once this many different providers in a row
# failed on the network itself (see ModelRouter._run_ranked).
_NETWORK_FAILURES_BEFORE_ABORT = 3

_NETWORK_ERROR_NAMES = (
    "connectionerror", "connecttimeout", "readtimeout", "timeout",
    "apiconnectionerror", "apitimeouterror", "connecterror",
    "sslerror", "proxyerror", "chunkedencodingerror",
)


def _failure_status(error: Any, status_code: int = 0) -> int:
    """HTTP status behind a provider exception, 0 if there isn't one.
    Reads the real status off the exception (requests' .response, the
    OpenAI/Groq SDKs' .status_code, google-genai's .code) instead of
    searching the message text for digits."""
    if status_code:
        return status_code
    response = getattr(error, "response", None)
    for candidate in (
        getattr(response, "status_code", None),
        getattr(error, "status_code", None),
        getattr(error, "code", None),
    ):
        if isinstance(candidate, int) and 100 <= candidate <= 599:
            return candidate
    return 0


def _classify_failure(error: Any, status_code: int = 0) -> str:
    """'rate_limit' | 'auth' | 'network' | 'error' — see
    ModelRouter._record_failure for what each one costs the model."""
    status = _failure_status(error, status_code)
    msg = str(error).lower()
    if status == 429:
        return "rate_limit"
    if status in (401, 403):
        return "auth"
    # This module's own provider wrappers raise Exception("429 rate limit:
    # ...") — matched at the START of the message only. A bare "429"
    # anywhere in the text (a token count, an id, a port) is not a rate
    # limit, and treating it as one cost the model 30 minutes.
    if msg.lstrip().startswith("429") or ("rate" in msg and "limit" in msg) \
            or "resource_exhausted" in msg or "quota" in msg or "too many requests" in msg:
        return "rate_limit"
    if isinstance(error, (ConnectionError, TimeoutError)):
        return "network"
    if isinstance(error, BaseException):
        for cls in type(error).__mro__:
            if cls.__name__.lower() in _NETWORK_ERROR_NAMES:
                return "network"
    return "error"


def _state_file_lock():
    """Cross-process lock for model_rankings.json (see
    ModelRouter._update_state). POSIX advisory lock on a sidecar file; on a
    platform without fcntl the atomic replace alone still prevents a
    truncated read."""
    import contextlib

    @contextlib.contextmanager
    def _lock():
        try:
            import fcntl
        except ImportError:
            yield
            return
        with open(RANKINGS_FILE.with_suffix(".lock"), "w") as lock_file:
            fcntl.flock(lock_file, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file, fcntl.LOCK_UN)

    return _lock()
