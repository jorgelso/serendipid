"""
The Life and Style sections: results of research made outside the app, shown
as they are, plus what the owner answers, marks and uploads.

Nothing here calls a model. Coding-agent sessions do the reading, research
and writing in a workspace folder of their own; a script there builds a small
database from it. This module only reads that database, and writes what the
owner does in the app to a second file in the same folder, where the next
session finds it. The app's own database is never written, and is read only
to leave out posts that may not be shown.

PERSONAL_DIR in backend/.env names the workspace. Without it the sections
say that they are not set up. Inside it:

    data/pi.db            results, opened read-only (see its `document`, `practice_final`, `outfit`, ... tables)
    data/feedback.db      made here on first use: `feedback` and `upload`
    data/uploads/         the uploaded pictures
    style/frames/<shortcode>/sheet_<n>.jpg   contact sheets the Style records were made from

The questions the sections ask are general ones and ship with the app
(personal_questions.json). A workspace may add its own in a `question`
table; those and every answer stay in the workspace, which is not part of
the repository.
"""

import hashlib
import io
import json
import os
import re
import secrets
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, UnidentifiedImageError

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
# Format as Pillow names it -> (extension, media type). Anything else is refused.
IMAGE_FORMATS = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png"), "WEBP": ("webp", "image/webp")}
UPLOAD_KINDS = {"reference", "own"}
SECTIONS = {"life", "style"}
# kind -> allowed values (None: free text in `value`). Each row is one thing
# the owner did; the newest row for a (section, kind, target) is the current one.
FEEDBACK_KINDS = {
    "phase": None,                                              # which step of the plan the owner is at
    "tick": {"done", "skipped", "clear"},                       # target "<mark id>@<period>"
    "review": None,                                             # the check every two weeks, value is JSON
    "practice": {"try_next", "doing", "not_for_me", "clear"},   # target is a practice id
    # target is a post, or "upload:<id>". love and not_me are about taste; not_reference says the post is
    # not a clothing reference at all: it leaves the list, is not used, and says nothing about taste.
    "mark": {"love", "not_me", "not_reference", "clear"},
    "piece": {"found", "skip", "clear"},                        # target is a piece of the buying list
    "answer": None,                                             # target is a question id, text in `note`
    "outfits_for": {"men", "women", "both"},                    # whose clothes the Style section makes outfits from
    "outfit": {"wear", "not_me", "clear"},                      # target is an outfit id
    "outfit_view": {"drawing", "photos"},                       # how the Outfits page shows an outfit
    "note": None,                                               # anything the next session should know
}
_ID = re.compile(r"^[A-Za-z0-9_.:@-]{1,80}$")
_SHEET = re.compile(r"^sheet_\d{1,3}\.jpg$")
_PRODUCT_IMAGE = re.compile(r"^[A-Za-z0-9_-]{1,40}\.(jpg|jpeg|png|webp)$")
_PHOTO = re.compile(r"^(saved_[A-Za-z0-9_-]{1,40}_\d{1,2}|web_\d{1,3})\.jpg$")
_QUESTIONS_FILE = Path(__file__).with_name("personal_questions.json")
_write_lock = threading.Lock()

_FEEDBACK_SCHEMA = """
CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, section TEXT NOT NULL, kind TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '', value TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS feedback_current ON feedback (section, kind, target, id);
CREATE TABLE IF NOT EXISTS upload (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, filename TEXT NOT NULL, original_name TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', media_type TEXT NOT NULL,
    width INTEGER, height INTEGER, bytes INTEGER, sha256 TEXT NOT NULL UNIQUE,
    uploaded_at TEXT NOT NULL, analysed_at TEXT, analysis TEXT NOT NULL DEFAULT '');
"""


class Refused(ValueError):
    """What was sent cannot be stored. The message is for the person."""


def _dir():
    path = os.environ.get("PERSONAL_DIR", "").strip()
    return Path(path) if path else None


def available() -> bool:
    root = _dir()
    return bool(root and (root / "data" / "pi.db").is_file())


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _results():
    conn = sqlite3.connect(f"file:{_dir() / 'data' / 'pi.db'}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return closing(conn)


def _feedback():
    """The owner's file. Made on first use, and only inside a workspace that exists."""
    conn = sqlite3.connect(_dir() / "data" / "feedback.db", timeout=10)
    conn.row_factory = sqlite3.Row
    conn.executescript(_FEEDBACK_SCHEMA)
    return closing(conn)


def _rows(conn, sql, params=()):
    return [dict(row) for row in conn.execute(sql, params)]


def _has(conn, table) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table,)).fetchone() is not None


def _loads(text, default):
    try:
        return json.loads(text) if text else default
    except ValueError:
        return default


def _current(section, kinds) -> dict:
    """{kind: {target: {value, note, at}}} from the newest row of each target."""
    marks = ",".join("?" * len(kinds))
    with _feedback() as conn:
        rows = _rows(conn, f"SELECT kind, target, value, note, created_at FROM feedback WHERE id IN ("
                           f"SELECT MAX(id) FROM feedback WHERE section = ? AND kind IN ({marks}) GROUP BY kind, target)",
                     (section, *kinds))
    found = {kind: {} for kind in kinds}
    for row in rows:
        if row["value"] != "clear":
            found[row["kind"]][row["target"]] = {"value": row["value"], "note": row["note"], "at": row["created_at"]}
    return found


# ── Reading ────────────────────────────────────────────────────────────────

def status() -> dict:
    with _results() as conn:
        count = lambda table: conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] if _has(conn, table) else 0
        documents = _rows(conn, "SELECT name, title, version, updated FROM document") if _has(conn, "document") else []
        counts = {name: count(name) for name in ("post", "practice_final", "factcheck", "style_record", "style_look", "question")}
    with _feedback() as conn:
        uploads = _rows(conn, "SELECT kind, COUNT(*) AS n, SUM(analysed_at IS NULL) AS unread FROM upload GROUP BY kind")
        last = conn.execute("SELECT MAX(created_at) FROM feedback").fetchone()[0]
    return {"documents": documents, "counts": counts, "uploads": uploads, "last_feedback": last}


def document(name: str):
    """One written result (the plan, the taste profile, ...) as markdown, or None."""
    with _results() as conn:
        if not _has(conn, "document"):
            return None
        row = conn.execute("SELECT name, title, version, updated, body FROM document WHERE name = ?", (name,)).fetchone()
        return dict(row) if row else None


def _split_sections(body: str) -> dict:
    """{number: markdown} for the "## <number>. Title" sections of a document."""
    parts = re.split(r"(?m)^## (\d+)\. ", body)
    return {int(parts[i]): "## " + parts[i] + ". " + re.sub(r"\n---\s*$", "", parts[i + 1].rstrip()).rstrip() for i in range(1, len(parts) - 1, 2)}


def life_now():
    """The step of the plan the owner is at: its text, what can be ticked this
    week, and the check made every two weeks. None when the results hold no plan."""
    plan, steps = document("life_plan"), document("life_now")
    if not plan or not steps:
        return None
    spec = _loads(steps["body"], {})
    sections = _split_sections(plan["body"])
    current = _current("life", ("phase", "tick", "review"))
    chosen = current["phase"].get("", {}).get("value")
    phases = spec.get("phases", [])
    phase = next((p for p in phases if p["id"] == chosen), phases[0] if phases else None)
    with _feedback() as conn:
        reviews = _rows(conn, "SELECT created_at AS at, value, note FROM feedback WHERE section = 'life' AND kind = 'review' ORDER BY id DESC LIMIT 6")
    return {
        "version": plan["version"],
        "phases": [{"id": p["id"], "label": p["label"]} for p in phases],
        "phase": phase and {**phase, "text": "\n\n".join(sections.get(n, "") for n in phase.get("sections", []))},
        "always": [{"label": a["label"], "text": sections.get(a["section"], "")} for a in spec.get("always", [])],
        "ticks": current["tick"],
        "review": {**spec.get("review", {}), "past": [{**r, "value": _loads(r["value"], {})} for r in reviews]},
    }


def life_practices(showable) -> dict:
    """Every practice found in the saved posts with what was decided about it,
    and the ones the research added."""
    with _results() as conn:
        practices = _rows(conn, "SELECT f.id, f.grp, f.decision, f.do_this, f.changed, f.evidence, f.claims, f.reason, f.merged_into, "
                                "p.name, p.effort, p.kind FROM practice_final f LEFT JOIN practice p ON p.id = f.id ORDER BY f.grp, f.id")
        links = _rows(conn, "SELECT practice_id, shortcode FROM practice_post")
        added = _rows(conn, "SELECT id, grp, name, do_this, why, evidence, source FROM practice_added ORDER BY grp, id")
    allowed = showable({link["shortcode"] for link in links})
    posts = {}
    for link in links:
        if link["shortcode"] in allowed:
            posts.setdefault(link["practice_id"], []).append(link["shortcode"])
    for practice in practices:
        practice["claims"] = _loads(practice["claims"], [])
        practice["posts"] = posts.get(practice["id"], [])
    return {"practices": practices, "added": added, "choices": _current("life", ("practice",))["practice"]}


def life_claims(showable) -> dict:
    """The checked claims with what the sources say, and how often each
    creator's claims held."""
    with _results() as conn:
        claims = _rows(conn, "SELECT c.id, c.grp, c.claim, c.acted_on_as, f.final_verdict AS verdict, f.finding, f.practical, "
                             "f.confidence, f.harm, f.verified FROM factcheck f JOIN claim c ON c.id = f.claim_id ORDER BY c.grp, c.id")
        sources = _rows(conn, "SELECT claim_id, url, title, year, type, says, opened FROM factcheck_source ORDER BY claim_id, n")
        links = _rows(conn, "SELECT claim_id, shortcode FROM claim_post")
        creators = _rows(conn, "SELECT creator, claims, held, stretched, failed FROM creator ORDER BY claims DESC") if _has(conn, "creator") else []
        second = _rows(conn, "SELECT claim_id, said, extraction_fair, fairer_claim, verdict, act, kernel, why, judged, judge_note FROM recheck") if _has(conn, "recheck") else []
        worth = _rows(conn, "SELECT claim_id, rating, practice, real_name, change, instead, how, expect, evidence, strength, basis, judge_note FROM worth") if _has(conn, "worth") else []
        worth_sources = _rows(conn, "SELECT claim_id, url, title, year, says, opened FROM worth_source ORDER BY claim_id, n") if _has(conn, "worth_source") else []
    allowed = showable({link["shortcode"] for link in links})
    by_claim = {claim["id"]: {**claim, "sources": [], "posts": []} for claim in claims}
    for source in sources:
        if source["claim_id"] in by_claim:
            by_claim[source.pop("claim_id")]["sources"].append({**source, "opened": bool(source["opened"])})
    for link in links:
        if link["claim_id"] in by_claim and link["shortcode"] in allowed:
            by_claim[link["claim_id"]]["posts"].append(link["shortcode"])
    for look in second:
        # A later, deeper reading of a claim the first check did not accept. Shown beside the first, never instead of it.
        if look["claim_id"] in by_claim:
            by_claim[look.pop("claim_id")]["second"] = {**look, "judged": bool(look["judged"])}
    for rating in worth:
        # Whether the thing the post asks for is worth doing, whatever the claim's wording came to. This leads on the page.
        if rating["claim_id"] in by_claim:
            by_claim[rating.pop("claim_id")]["worth"] = {**rating, "sources": []}
    for source in worth_sources:
        if "worth" in by_claim.get(source["claim_id"], {}):
            by_claim[source.pop("claim_id")]["worth"]["sources"].append({**source, "opened": bool(source["opened"])})
    return {"claims": list(by_claim.values()), "creators": creators}


def questions(section: str) -> list:
    """What the research cannot know and asks the owner, with the answers
    given here. The general questions ship with the app and suit anyone; a
    workspace may add follow-ups of its own (`source: "research"`)."""
    general = [{"heading": "", "why": "", "choices": [], **question, "status": "open", "recorded": "", "source": "general"}
               for question in _loads(_QUESTIONS_FILE.read_text(encoding="utf-8"), {}).get(section, [])]
    with _results() as conn:
        added = _rows(conn, "SELECT id, heading, text, status, recorded FROM question WHERE section = ? ORDER BY n", (section,)) if _has(conn, "question") else []
    asked = general + [{**question, "why": "", "choices": [], "source": "research"} for question in added]
    answers = _current(section, ("answer",))["answer"]
    for question in asked:
        answer = answers.get(question["id"], {})
        question["answer"], question["answered_at"] = answer.get("note"), answer.get("at")
        if question["answer"] and question["source"] == "general":
            question["status"] = "answered"
    return asked


def style_references(showable) -> dict:
    """The saved posts read for their clothes: each with its outfits and
    garments, its contact sheets, and the owner's mark."""
    with _results() as conn:
        records = _rows(conn, "SELECT r.shortcode, r.relevance, r.wearer, r.summary, r.advice, r.grooming, r.brands, r.setting_mood, "
                              "r.why_saved, r.sheets, p.username FROM style_record r LEFT JOIN post p ON p.shortcode = r.shortcode "
                              "WHERE r.relevance != 'not_style' ORDER BY r.shortcode")
        looks = _rows(conn, "SELECT shortcode, n, at, wearer, palette, silhouette, formality, season, aesthetic, details FROM style_look ORDER BY shortcode, n")
        garments = _rows(conn, "SELECT shortcode, look, slot, item, colour, material, fit FROM style_garment")
        carried = _rows(conn, "SELECT shortcode, look, audience, carries, translation FROM style_carry WHERE strength != 'none'") if _has(conn, "style_carry") else []
    allowed = showable({record["shortcode"] for record in records})
    by_look = {}
    for garment in garments:
        by_look.setdefault((garment.pop("shortcode"), garment.pop("look")), []).append(garment)
    # What a look worn by one gender gives to outfits for the other: colours and where they sit, cloth, shape.
    carry = {(row.pop("shortcode"), row.pop("look")): row for row in carried}
    by_post = {}
    for look in looks:
        for key in ("palette", "aesthetic"):
            look[key] = _loads(look[key], [])
        look["garments"] = by_look.get((look["shortcode"], look["n"]), [])
        look["carry"] = carry.get((look["shortcode"], look["n"]))
        by_post.setdefault(look.pop("shortcode"), []).append(look)
    shown = []
    for record in records:
        if record["shortcode"] not in allowed:
            continue
        for key in ("advice", "brands", "sheets"):
            record[key] = _loads(record[key], [])
        shown.append({**record, "looks": by_post.get(record["shortcode"], [])})
    return {"references": shown, "marks": _current("style", ("mark",))["mark"]}


def outfits_for() -> str:
    """Whose clothes the owner wants outfits made from: men, women or both (the default)."""
    return _current("style", ("outfits_for",))["outfits_for"].get("", {}).get("value") or "both"


def outfit_view() -> str:
    """Whether the owner last looked at the outfits as drawings (the default) or as photos."""
    return _current("style", ("outfit_view",))["outfit_view"].get("", {}).get("value") or "drawing"


def _site(url: str) -> str:
    host = urlparse(url or "").netloc.lower()
    return host[4:] if host.startswith("www.") else host


def _web_address(url) -> bool:
    """True for an http or https address. The workspace's links are shown as
    links, so nothing else (a script address, a file) may pass."""
    parts = urlparse(url) if isinstance(url, str) else None
    return bool(parts and parts.scheme in ("http", "https") and parts.netloc)


def style_outfits(showable) -> dict:
    """The outfits made from the owner's taste, each with the pieces it is
    drawn from, the saved looks behind it, and real pictures when the
    workspace has some that show the outfit: `web` ones found for it, then
    `saved` ones, frames of saved posts."""
    with _results() as conn:
        if not _has(conn, "outfit"):
            return {"outfits": [], "marks": {}, "outfits_for": outfits_for(), "view": outfit_view()}
        photos = _rows(conn, "SELECT outfit_id, kind, file, shortcode, look, translated, source_url, title, note FROM outfit_photo ORDER BY outfit_id, n") if _has(conn, "outfit_photo") else []
        outfits = _rows(conn, "SELECT id, audience, title, register, occasion, weather, palette, pieces, why, wear, sources, after_piece FROM outfit ORDER BY n")
        sheets = {row["shortcode"]: _loads(row["sheets"], []) for row in _rows(conn, "SELECT shortcode, sheets FROM style_record")}
    for outfit in outfits:
        for key in ("weather", "palette", "pieces", "sources"):
            outfit[key] = _loads(outfit[key], [])
    allowed = showable({source["shortcode"] for outfit in outfits for source in outfit["sources"]} | {photo["shortcode"] for photo in photos if photo["shortcode"]})
    shown: dict = {}
    for photo in photos:
        if photo["kind"] == "saved" and photo["shortcode"] not in allowed:
            continue
        shown.setdefault(photo.pop("outfit_id"), []).append({**photo, "translated": bool(photo["translated"]), "site": _site(photo["source_url"])})
    for outfit in outfits:
        for piece in outfit["pieces"]:
            # Where to buy the piece: shop searches the workspace wrote. Kept only when they are web addresses.
            if isinstance(piece, dict) and "buy" in piece:
                piece["buy"] = [link for link in piece["buy"] or [] if isinstance(link, dict) and _web_address(link.get("url")) and isinstance(link.get("store"), str)]
        outfit["sources"] = [{**source, "sheet": (sheets.get(source["shortcode"]) or [None])[0]} for source in outfit["sources"] if source["shortcode"] in allowed]
        outfit["photos"] = shown.get(outfit["id"], [])
    return {"outfits": outfits, "marks": _current("style", ("outfit",))["outfit"], "outfits_for": outfits_for(), "view": outfit_view()}


def outfit_photo_path(outfit_id: str, name: str, showable):
    """The file of one picture of an outfit, or None. Only pictures the workspace
    lists are served, and a frame of a saved post only while that post may be shown."""
    if not _ID.match(outfit_id) or not _PHOTO.match(name):
        return None
    with _results() as conn:
        if not _has(conn, "outfit_photo"):
            return None
        row = conn.execute("SELECT kind, shortcode FROM outfit_photo WHERE outfit_id = ? AND file = ?", (outfit_id, name)).fetchone()
    if not row or (row["kind"] == "saved" and not showable({row["shortcode"]})):
        return None
    path = _dir() / "style" / "outfits" / "photos" / outfit_id / name
    return path if path.is_file() else None


def style_pieces() -> dict:
    """The pieces of the buying list, in order, with what the owner said about
    each. When the workspace has them, a piece also carries what to look for,
    `products` a research session found for it (a shop, a page, sometimes a
    price and a picture kept in the workspace) and `links`, the shops' own
    searches for it. The backend opens none of these addresses."""
    with _results() as conn:
        if not _has(conn, "wardrobe_piece"):
            return {"pieces": [], "found": {}}
        what = "what" if "what" in {row["name"] for row in conn.execute("PRAGMA table_info(wardrobe_piece)")} else "NULL AS what"
        pieces = _rows(conn, f"SELECT id, n, title, {what} FROM wardrobe_piece ORDER BY n")
        products = _rows(conn, "SELECT piece_id, store, title, url, price, image, second_hand, opened, note FROM wardrobe_product ORDER BY piece_id, n") if _has(conn, "wardrobe_product") else []
        links = _rows(conn, "SELECT piece_id, store, url FROM wardrobe_link ORDER BY piece_id, n") if _has(conn, "wardrobe_link") else []
    by_id = {piece["id"]: {**piece, "products": [], "links": []} for piece in pieces}
    for product in products:
        piece = by_id.get(product.pop("piece_id"))
        if piece and _web_address(product["url"]):
            piece["products"].append({**product, "second_hand": bool(product["second_hand"]), "opened": bool(product["opened"]), "site": _site(product["url"])})
    for link in links:
        piece = by_id.get(link.pop("piece_id"))
        if piece and _web_address(link["url"]):
            piece["links"].append(link)
    return {"pieces": list(by_id.values()), "found": _current("style", ("piece",))["piece"]}


def piece_image_path(piece_id: str, name: str):
    """The file of one product picture of a buying-list piece, or None. Only
    pictures the workspace lists are served."""
    if not _ID.match(piece_id) or not _PRODUCT_IMAGE.match(name):
        return None
    with _results() as conn:
        if not _has(conn, "wardrobe_product"):
            return None
        row = conn.execute("SELECT 1 FROM wardrobe_product WHERE piece_id = ? AND image = ?", (piece_id, name)).fetchone()
    if not row:
        return None
    path = _dir() / "style" / "wardrobe" / "images" / piece_id / name
    return path if path.is_file() else None


def frame_path(shortcode: str, name: str, showable):
    """The file of one contact sheet, or None."""
    if not _ID.match(shortcode) or not _SHEET.match(name) or not showable({shortcode}):
        return None
    path = _dir() / "style" / "frames" / shortcode / name
    return path if path.is_file() else None


# ── Writing ────────────────────────────────────────────────────────────────

def add_feedback(section: str, kind: str, target: str = "", value: str = "", note: str = "") -> dict:
    if section not in SECTIONS or kind not in FEEDBACK_KINDS:
        raise Refused("Unknown kind of feedback.")
    if target and not _ID.match(target):
        raise Refused("Unknown target.")
    allowed = FEEDBACK_KINDS[kind]
    if allowed is not None and value not in allowed:
        raise Refused("Unknown value.")
    value, note = value.strip()[:4000], note.strip()[:8000]
    if allowed is None and not (value or note):
        raise Refused("Nothing was written.")
    with _write_lock, _feedback() as conn:
        cursor = conn.execute("INSERT INTO feedback (created_at, section, kind, target, value, note) VALUES (?, ?, ?, ?, ?, ?)",
                              (_now(), section, kind, target, value, note))
        conn.commit()
        return {"id": cursor.lastrowid}


def _uploads_dir() -> Path:
    path = _dir() / "data" / "uploads"
    path.mkdir(parents=True, exist_ok=True)
    return path


def uploads(kind=None) -> list:
    with _feedback() as conn:
        rows = _rows(conn, "SELECT id, kind, original_name, note, source, width, height, bytes, uploaded_at, analysed_at, analysis "
                           "FROM upload WHERE (? IS NULL OR kind = ?) ORDER BY uploaded_at DESC, id", (kind, kind))
    marks = _current("style", ("mark",))["mark"]
    return [{**row, "mark": marks.get(f"upload:{row['id']}", {}).get("value")} for row in rows]


def add_upload(data: bytes, original_name: str = "", kind: str = "reference", note: str = "", source: str = "") -> dict:
    """Store one picture. The same picture sent twice is stored once, and the
    first row is returned with `duplicate: True`."""
    if kind not in UPLOAD_KINDS:
        raise Refused("Unknown kind of picture.")
    if not data:
        raise Refused("The file is empty.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise Refused(f"The picture is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            fmt, (width, height) = image.format, image.size
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise Refused("That file is not a picture this page can read. Use JPEG, PNG or WebP.") from None
    if fmt not in IMAGE_FORMATS:
        raise Refused("Use a JPEG, PNG or WebP picture. A screenshot of the picture also works.")
    extension, media_type = IMAGE_FORMATS[fmt]
    digest = hashlib.sha256(data).hexdigest()
    with _write_lock, _feedback() as conn:
        existing = conn.execute("SELECT id FROM upload WHERE sha256 = ?", (digest,)).fetchone()
        if existing:
            return {"id": existing["id"], "duplicate": True}
        # The name on disk is made here, never taken from the upload.
        upload_id = secrets.token_hex(8)
        filename = f"{upload_id}.{extension}"
        (_uploads_dir() / filename).write_bytes(data)
        conn.execute("INSERT INTO upload (id, kind, filename, original_name, note, source, media_type, width, height, bytes, sha256, uploaded_at) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                     (upload_id, kind, filename, os.path.basename(original_name or "")[:200], note.strip()[:4000], source.strip()[:1000],
                      media_type, width, height, len(data), digest, _now()))
        conn.commit()
    return {"id": upload_id, "duplicate": False}


def upload_file(upload_id: str):
    """(path, media type) of a stored picture, or None."""
    with _feedback() as conn:
        row = conn.execute("SELECT filename, media_type FROM upload WHERE id = ?", (upload_id,)).fetchone()
    if not row:
        return None
    path = _uploads_dir() / row["filename"]
    return (path, row["media_type"]) if path.is_file() else None


def update_upload(upload_id: str, note=None, source=None, kind=None) -> bool:
    if kind is not None and kind not in UPLOAD_KINDS:
        raise Refused("Unknown kind of picture.")
    with _write_lock, _feedback() as conn:
        row = conn.execute("SELECT note FROM upload WHERE id = ?", (upload_id,)).fetchone()
        if not row:
            return False
        changes = {"note": note and note.strip()[:4000] if note is not None else None,
                   "source": source and source.strip()[:1000] if source is not None else None, "kind": kind}
        changes = {column: value for column, value in changes.items() if value is not None}
        if "note" in changes and changes["note"] != row["note"]:
            # A changed note has to be read again by the next session.
            changes["analysed_at"] = None
        if changes:
            conn.execute(f"UPDATE upload SET {', '.join(f'{column} = ?' for column in changes)} WHERE id = ?", (*changes.values(), upload_id))
            conn.commit()
        return True


def delete_upload(upload_id: str) -> bool:
    with _write_lock, _feedback() as conn:
        row = conn.execute("SELECT filename FROM upload WHERE id = ?", (upload_id,)).fetchone()
        if not row:
            return False
        conn.execute("DELETE FROM upload WHERE id = ?", (upload_id,))
        conn.commit()
    (_uploads_dir() / row["filename"]).unlink(missing_ok=True)
    return True
