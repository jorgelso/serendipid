"""The read-only pages over an analysis made outside the app."""

import json
import sqlite3

import pytest

from core.creative import manual

from .conftest import make_post
from .test_look import claim, raw

SCHEMA = """
CREATE TABLE meta (key TEXT, value TEXT);
CREATE TABLE records (shortcode TEXT, run TEXT, role TEXT, one_line TEXT, raw TEXT);
CREATE TABLE checks (verdict TEXT);
CREATE TABLE owner_labels (shortcode TEXT, question_set TEXT, answer TEXT);
CREATE TABLE relations (id INTEGER, from_shortcode TEXT, to_shortcode TEXT, kind TEXT, need TEXT, effect TEXT, judged TEXT);
CREATE TABLE link_groups (id TEXT, title TEXT, verdict TEXT, project TEXT, why TEXT, made_by TEXT);
CREATE TABLE link_group_posts (group_id TEXT, position INTEGER, shortcode TEXT, slot TEXT, gives TEXT);
CREATE TABLE proposals (id TEXT, start_shortcode TEXT, title TEXT, card TEXT, method TEXT, owner_rank INTEGER, owner_would_start INTEGER);
"""


@pytest.fixture
def analysis(tmp_path, monkeypatch, db):
    for name in ("lamp", "poem", "secret"):
        make_post(db, name)
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'secret'")
    path = tmp_path / "manual analysis.db"
    conn = sqlite3.connect(path)
    conn.executescript(SCHEMA)
    for name in ("lamp", "poem", "secret"):
        record = raw([{**claim(), "where": None}])
        conn.execute("INSERT INTO records VALUES (?, 'full-v2', 'work', 'x', ?)", (name, json.dumps(record)))
    conn.execute("INSERT INTO meta VALUES ('howto:lamp', '{\"short_answer\": \"one lamp\"}')")
    conn.execute("INSERT INTO owner_labels VALUES ('lamp', 'pilot', '{\"note\": \"the light\"}')")
    conn.executemany("INSERT INTO relations VALUES (?, 'lamp', ?, 'idea_partner', 'n', 'e', NULL)", [(1, "poem"), (2, "secret")])
    card = {"idea": "i", "limit": "l", "first_hour": "f", "needs": "n"}
    for id_, other in (("a", "poem"), ("b", "secret")):
        lines = [{"slot": "why", "text": "t", "from": "NEW"}, {"slot": "form", "text": "t", "from": other}]
        conn.execute("INSERT INTO proposals VALUES (?, 'lamp', 'T', ?, 'm', 1, 1)", (id_, json.dumps({**card, "lines": lines})))
    conn.commit()
    conn.close()
    monkeypatch.setenv("CREATIVE_MANUAL_DB", str(path))
    return path


def test_hidden_posts_and_what_uses_them_are_left_out(db, analysis):
    seen = manual.overview(db.showable_posts)
    assert [p["shortcode"] for p in seen["posts"]] == ["lamp", "poem"]
    assert [i["id"] for i in seen["ideas"]] == ["a"]
    assert [p["other"] for p in seen["pairs"]] == ["poem"]
    assert manual.post("secret", db.showable_posts) is None


def test_a_post_comes_with_its_research_note_and_links(db, analysis):
    post = manual.post("lamp", db.showable_posts)
    assert post["research"] == {"short_answer": "one lamp"} and post["note"] == "the light"
    assert post["record"]["claims"][0]["where"] == {}
    assert len(manual.post("poem", db.showable_posts)["ideas"]) == 1, "also where the post is only a part of the idea"


def test_the_file_is_never_written_to(db, analysis):
    before = analysis.read_bytes()
    manual.overview(db.showable_posts)
    with manual._open() as conn, pytest.raises(sqlite3.OperationalError):
        conn.execute("DELETE FROM meta")
    assert analysis.read_bytes() == before


def test_without_a_file_there_is_nothing_to_show(monkeypatch, tmp_path):
    monkeypatch.delenv("CREATIVE_MANUAL_DB", raising=False)
    assert not manual.available()
    monkeypatch.setenv("CREATIVE_MANUAL_DB", str(tmp_path / "missing.db"))
    assert not manual.available()
