"""
Read-only view of an analysis made outside the app, before the Creativity
section could do it: records of posts, ideas, links between posts and research
on how a work was made. It stays in a database of its own, so that it is never
mixed up with what the app produced.

CREATIVE_MANUAL_DB in backend/.env names that database. Without it there are no
such pages. The queries below show which tables and columns it needs; the
records have the shape of look.SCHEMA.
"""

import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path


def _path():
    path = os.getenv("CREATIVE_MANUAL_DB", "").strip()
    return Path(path).expanduser() if path else None


def available() -> bool:
    path = _path()
    return bool(path and path.is_file())


def _open():
    conn = sqlite3.connect(f"{_path().resolve().as_uri()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return closing(conn)


def _rows(conn, sql, *args) -> list:
    return [dict(r) for r in conn.execute(sql, args)]


def _idea(row) -> dict:
    """An idea card. A line comes from a post, or is "NEW" or "KNOWN"."""
    card = json.loads(row["card"])
    return {
        "id": row["id"], "title": row["title"], "start": row["start_shortcode"], "idea": card["idea"], "lines": card["lines"],
        "limit": card["limit"], "first_hour": card["first_hour"], "needs": card["needs"], "method": row["method"],
        "rank": row["owner_rank"], "would_start": None if row["owner_would_start"] is None else bool(row["owner_would_start"]),
    }


def _links(conn, showable) -> dict:
    """Ideas, pairs and groups. One that uses a post which may not be shown is left out."""
    posts = {}
    for row in _rows(conn, "SELECT * FROM link_group_posts ORDER BY group_id, position"):
        posts.setdefault(row["group_id"], []).append({k: row[k] for k in ("shortcode", "slot", "gives")})
    ideas = [_idea(r) for r in _rows(conn, "SELECT * FROM proposals ORDER BY start_shortcode, owner_rank IS NULL, owner_rank, id")]
    pairs = _rows(conn, "SELECT from_shortcode AS start, to_shortcode AS other, kind, need, effect, judged FROM relations ORDER BY id")
    groups = [{**g, "posts": posts.get(g["id"], [])}
              for g in _rows(conn, "SELECT id, title, verdict, project, why, made_by FROM link_groups ORDER BY rowid")]
    used = {
        "ideas": lambda i: {i["start"], *(line["from"] for line in i["lines"] if line["from"] not in ("NEW", "KNOWN"))},
        "pairs": lambda p: {p["start"], p["other"]},
        "groups": lambda g: {p["shortcode"] for p in g["posts"]},
    }
    found = {"ideas": ideas, "pairs": pairs, "groups": groups}
    allowed = showable({sc for kind, entries in found.items() for e in entries for sc in used[kind](e)})
    return {kind: [e for e in entries if used[kind](e) <= allowed] for kind, entries in found.items()}


def overview(showable) -> dict:
    """Everything but the records themselves. `showable(shortcodes)` returns those that may be shown."""
    with _open() as conn:
        posts = _rows(conn, "SELECT shortcode, role, one_line, raw FROM records WHERE run = 'full-v2' ORDER BY shortcode")
        allowed = showable({p["shortcode"] for p in posts})
        researched = {r["key"].split(":", 1)[1] for r in _rows(conn, "SELECT key FROM meta WHERE key LIKE 'howto:%'")}
        return {
            "posts": [{"shortcode": p["shortcode"], "role": p["role"], "one_line": p["one_line"],
                       "disciplines": json.loads(p["raw"])["disciplines"], "researched": p["shortcode"] in researched}
                      for p in posts if p["shortcode"] in allowed],
            "checks": {r["verdict"]: r["n"] for r in _rows(conn, "SELECT verdict, COUNT(*) AS n FROM checks GROUP BY verdict")},
            **_links(conn, showable),
        }


def post(shortcode: str, showable):
    """One post: its record, the research on how it was made (null for most),
    the owner's own note, and the ideas, pairs and groups that use it. None if
    there is no record."""
    with _open() as conn:
        row = conn.execute("SELECT raw FROM records WHERE run = 'full-v2' AND shortcode = ?", (shortcode,)).fetchone()
        if not row or not showable({shortcode}):
            return None
        record = json.loads(row["raw"])
        how = record["how_to_make"]
        for entry in (*record["claims"], *record["techniques"], *record["items"], *record["offers"], *how["steps"], *how["needs"]):
            entry["where"] = entry.get("where") or {}
        research = conn.execute("SELECT value FROM meta WHERE key = ?", (f"howto:{shortcode}",)).fetchone()
        note = conn.execute("SELECT json_extract(answer, '$.note') FROM owner_labels WHERE question_set = 'pilot' AND shortcode = ?",
                            (shortcode,)).fetchone()
        links = _links(conn, showable)
        return {
            "shortcode": shortcode, "record": record, "research": json.loads(research[0]) if research else None,
            "note": (note[0] or "").strip() or None if note else None,
            "ideas": [i for i in links["ideas"] if shortcode == i["start"] or shortcode in {x["from"] for x in i["lines"]}],
            "pairs": [p for p in links["pairs"] if shortcode in (p["start"], p["other"])],
            "groups": [g for g in links["groups"] if shortcode in {p["shortcode"] for p in g["posts"]}],
        }
