"""
Calls to the Claude API for the Creativity section, with token counts and
prices. Kept apart from core/model_router.py on purpose: a creative job names
one model and waits when it is unavailable. The router would fall back to a
weaker one, whose answer looks just as valid.
"""

import base64
import io
import json
import time
from datetime import datetime, timedelta, timezone
from typing import Dict, Iterable, List, Optional, Tuple

import requests
from urllib3.exceptions import NewConnectionError

from core.router.registry import ANTHROPIC_API_VERSION

API = "https://api.anthropic.com/v1/messages"
BATCHES = API + "/batches"

# USD per million tokens: input, output, cache read (checked 2026-12-28).
# A cache write costs 1.25 x input, a batch half of all tokens.
PRICES = {
    "claude-opus-5-6": (4.0, 20.0, 0.20),
    "claude-sonnet-5-6": (2.0, 10.0, 0.10),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
}
WEB_SEARCH_USD = 0.01  # each, on top of the tokens
BUSY = (408, 429, 500, 502, 503, 504, 529)


class ClaudeError(Exception):
    """The API refused the request or could not be reached. Nothing was billed."""


class ConnectionLost(ClaudeError):
    """No answer came back. Unless `sent` is False, the request may have arrived and be paid for."""

    def __init__(self, message: str, sent: bool = True):
        super().__init__(message)
        self.sent = sent


def may_be_paid(error: Exception) -> bool:
    """Whether the request this ended may still turn up on the bill."""
    return isinstance(error, ConnectionLost) and error.sent


def _never_sent(e: requests.RequestException) -> bool:
    """No connection was made: offline, or the address was not found."""
    return isinstance(e, requests.ConnectTimeout) or isinstance(getattr(e.args[0] if e.args else None, "reason", None), NewConnectionError)


def _headers(key: Optional[str]) -> Dict[str, str]:
    if not key:
        raise ClaudeError("No Anthropic API key is set. Add ANTHROPIC_API_KEY in the settings.")
    return {"x-api-key": key, "anthropic-version": ANTHROPIC_API_VERSION, "Content-Type": "application/json"}


def _call(method: str, url: str, key: str, tries: int = 4, timeout: int = 60, resend: bool = True, **kwargs) -> requests.Response:
    """Waits and retries while the API is busy; any other refusal is raised at once.
    With `resend` False a dropped connection is raised too: the request may have
    arrived, and sending it again could pay for it twice."""
    headers = _headers(key)
    for attempt in range(tries):
        last = attempt == tries - 1
        try:
            resp = requests.request(method, url, headers=headers, timeout=timeout, **kwargs)
        except requests.RequestException as e:
            if last or not resend:
                raise ConnectionLost(f"Could not reach the Claude API ({type(e).__name__}).", sent=not _never_sent(e))
            time.sleep(5 * 2 ** attempt)
            continue
        if resp.ok:
            return resp
        if resp.status_code not in BUSY or last:
            raise ClaudeError(f"The Claude API answered {resp.status_code}: {_message(resp)}")
        time.sleep(float(resp.headers.get("retry-after") or 5 * 2 ** attempt))
    raise ClaudeError("no tries left")


def _message(resp: requests.Response) -> str:
    try:
        return resp.json()["error"]["message"][:300]
    except (ValueError, KeyError, TypeError):
        return resp.text[:300]


def send(request: Dict, key: str, resend: bool = True) -> Dict:
    """One Messages call, answered directly."""
    return _call("POST", API, key, timeout=600, resend=resend, json=request).json()


def create_batch(requests_by_id: Dict[str, Dict], key: str, known: Iterable[str] = ()) -> str:
    """Send a batch and return its id. After a dropped connection it first
    looks whether the batch arrived, so that nothing is paid for twice.
    `known` are batch ids that are certainly another one."""
    body = {"requests": [{"custom_id": i, "params": params} for i, params in requests_by_id.items()]}
    started = datetime.now(timezone.utc)
    for attempt in range(3):
        try:
            return _call("POST", BATCHES, key, tries=1, timeout=600, json=body).json()["id"]
        except ConnectionLost:
            time.sleep(15)
            arrived = find_batch(started, len(requests_by_id), key, known)
            if arrived:
                return arrived
        except ClaudeError as e:
            if attempt == 2 or not any(f"answered {code}" in str(e) for code in BUSY):
                raise
            time.sleep(15 * 2 ** attempt)
    raise ConnectionLost("The connection dropped three times while sending. It will be tried again later.")


def find_batch(since: datetime, size: int, key: str, known: Iterable[str] = ()) -> Optional[str]:
    """The batch of `size` requests created since then that is not in `known`, if there is one."""
    listed = _call("GET", BATCHES, key, params={"limit": 100}).json()["data"]
    known, earliest = set(known), since - timedelta(seconds=30)
    for batch in listed:
        created = datetime.fromisoformat(batch["created_at"].replace("Z", "+00:00"))
        if batch["id"] not in known and created >= earliest and sum(batch["request_counts"].values()) == size:
            return batch["id"]
    return None


def batch_results(batch_id: str, key: str) -> Optional[Dict[str, Dict]]:
    """{custom_id: result}, or None while the batch is still running."""
    batch = _call("GET", f"{BATCHES}/{batch_id}", key).json()
    if batch["processing_status"] != "ended":
        return None
    lines = _call("GET", batch["results_url"], key, timeout=300).content.decode().splitlines()
    return {row["custom_id"]: row["result"] for row in map(json.loads, lines) if row}


def image_blocks(sheets: List[Tuple[str, bytes]]) -> List[Dict]:
    """[(label, jpeg bytes)] as message content."""
    blocks = []
    for label, jpeg in sheets:
        blocks.append({"type": "text", "text": f"{label}:"})
        blocks.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg",
                                                   "data": base64.b64encode(jpeg).decode()}})
    return blocks


def cost_usd(model: str, usage: Dict, batch: bool = False) -> float:
    price_in, price_out, price_read = PRICES[model]
    total = (usage.get("input_tokens", 0) * price_in + (usage.get("cache_creation_input_tokens") or 0) * price_in * 1.25
             + (usage.get("cache_read_input_tokens") or 0) * price_read + usage.get("output_tokens", 0) * price_out) / 1e6
    searches = (usage.get("server_tool_use") or {}).get("web_search_requests") or 0
    return (total / 2 if batch else total) + searches * WEB_SEARCH_USD


def request_tokens(request: Dict, sheets: List[Tuple[str, bytes]]) -> int:
    """More input tokens than this request has. `sheets` are the images in its first message."""
    from PIL import Image

    tokens = 0
    for _, jpeg in sheets:
        width, height = Image.open(io.BytesIO(jpeg)).size
        tokens += (width // 28 + 1) * (height // 28 + 1)
    for block in request["messages"][0]["content"]:
        if block["type"] == "text":
            tokens += len(block["text"].encode()) // 2
    rest = [request.get("system", ""), request["output_config"], request["messages"][1:]]
    return tokens + sum(len(json.dumps(part, ensure_ascii=False).encode()) for part in rest) // 2


def worst_case_usd(request: Dict, sheets: List[Tuple[str, bytes]], batch: bool = False) -> float:
    """More than this request can cost: every token of max_tokens used, and the input counted generously."""
    return cost_usd(request["model"], {"cache_creation_input_tokens": request_tokens(request, sheets),
                                       "output_tokens": request["max_tokens"]}, batch)
