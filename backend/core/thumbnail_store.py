"""
Thumbnails on disk instead of inside the `analyses` row.

The analysis pipeline produces a post's thumbnail as a base64 `data:` URI
(main.py's _jpg_to_thumbnail). Stored as is, that is ~170 KB of text in every
row, sent again inside every /export. save_analysis() calls
externalize_thumbnail() so the image goes to static/thumbnails/<shortcode>.<ext>
and the row keeps only the "/static/thumbnails/..." path — a form every
client already understands (the same one a restored ZIP export uses), served
by the token-protected GET /static route.

Rows written before this existed are moved by
scripts/migrations/externalize_blobs.py; until that is run they keep working,
since clients still accept a data URI.
"""

import base64
import binascii
import hashlib
import os
import re
from pathlib import Path

from core.env_file import BACKEND_DIR

THUMBNAILS_DIR = BACKEND_DIR / "static" / "thumbnails"

_DATA_URI = re.compile(r"^data:image/(jpeg|jpg|png|webp|gif);base64,", re.IGNORECASE)
_EXTENSIONS = {"jpeg": "jpg", "jpg": "jpg", "png": "png", "webp": "webp", "gif": "gif"}
_SAFE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,120}$")


def thumbnail_filename(shortcode: str, extension: str) -> str:
    """File name for a post's thumbnail. A shortcode that isn't plainly safe
    as a file name (webpage posts can use anything) is replaced by its hash."""
    stem = shortcode if _SAFE_NAME.match(shortcode or "") else hashlib.sha1(
        (shortcode or "").encode("utf-8")).hexdigest()
    return f"{stem}.{extension}"


def decode_data_uri(thumbnail: str):
    """(extension, bytes) for a base64 raster-image data URI, else None."""
    match = _DATA_URI.match(thumbnail or "")
    if not match:
        return None
    try:
        data = base64.b64decode(thumbnail[match.end():], validate=False)
    except (binascii.Error, ValueError):
        return None
    if not data:
        return None
    return _EXTENSIONS[match.group(1).lower()], data


def externalize_thumbnail(shortcode: str, thumbnail: str) -> str:
    """Write a data-URI thumbnail to THUMBNAILS_DIR and return its
    "/static/thumbnails/<file>" path. Anything that is not a base64 image
    data URI (an http URL, an existing /static path, "") is returned
    unchanged, and so is the data URI itself if the file can't be written —
    a thumbnail must never be lost, or fail a save, over this."""
    decoded = decode_data_uri(thumbnail)
    if decoded is None:
        return thumbnail
    extension, data = decoded
    name = thumbnail_filename(shortcode, extension)
    target = Path(THUMBNAILS_DIR) / name
    tmp = target.with_name(f".{name}.{os.getpid()}.tmp")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_bytes(data)
        os.replace(tmp, target)
    except OSError as e:
        print(f"[WARNING]  Could not write thumbnail file for {shortcode}: {e}")
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        return thumbnail
    return f"/static/thumbnails/{name}"
