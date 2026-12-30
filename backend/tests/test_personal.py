"""The Life and Style sections: results read from a workspace, the owner's
feedback and uploaded pictures written beside them. No model is involved."""

import io
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import api
import api_common
from core import personal

from .conftest import make_post

SCHEMA = """
CREATE TABLE post (shortcode TEXT, username TEXT);
CREATE TABLE document (name TEXT, title TEXT, version TEXT, updated TEXT, body TEXT);
CREATE TABLE question (id TEXT, section TEXT, n INT, heading TEXT, text TEXT, status TEXT, recorded TEXT);
CREATE TABLE wardrobe_piece (id TEXT, n INT, title TEXT);
CREATE TABLE recheck (claim_id TEXT, said TEXT, extraction_fair TEXT, fairer_claim TEXT, verdict TEXT, act TEXT, kernel TEXT, why TEXT, judged INT, judge_note TEXT);
CREATE TABLE creator (creator TEXT, claims INT, held INT, stretched INT, failed INT);
CREATE TABLE worth (claim_id TEXT, rating TEXT, practice TEXT, real_name TEXT, change TEXT, instead TEXT, how TEXT, expect TEXT, evidence TEXT, strength TEXT, basis TEXT, judge_note TEXT);
CREATE TABLE worth_source (claim_id TEXT, n INT, url TEXT, title TEXT, year INT, says TEXT, opened INT);
CREATE TABLE practice (id TEXT, name TEXT, effort TEXT, kind TEXT);
CREATE TABLE practice_final (id TEXT, grp TEXT, decision TEXT, do_this TEXT, changed TEXT, evidence TEXT, claims TEXT, reason TEXT, merged_into TEXT);
CREATE TABLE practice_added (id TEXT, grp TEXT, name TEXT, do_this TEXT, why TEXT, evidence TEXT, source TEXT);
CREATE TABLE practice_post (practice_id TEXT, shortcode TEXT);
CREATE TABLE claim (id TEXT, grp TEXT, claim TEXT, acted_on_as TEXT);
CREATE TABLE factcheck (claim_id TEXT, final_verdict TEXT, finding TEXT, practical TEXT, confidence TEXT, harm TEXT, verified TEXT);
CREATE TABLE factcheck_source (claim_id TEXT, n INT, url TEXT, title TEXT, year INT, type TEXT, says TEXT, opened INT);
CREATE TABLE claim_post (claim_id TEXT, shortcode TEXT);
CREATE TABLE style_record (shortcode TEXT, relevance TEXT, wearer TEXT, summary TEXT, advice TEXT, grooming TEXT, brands TEXT, setting_mood TEXT, why_saved TEXT, sheets TEXT);
CREATE TABLE style_look (shortcode TEXT, n INT, at TEXT, wearer TEXT, palette TEXT, silhouette TEXT, formality INT, season TEXT, aesthetic TEXT, details TEXT);
CREATE TABLE style_garment (shortcode TEXT, look INT, slot TEXT, item TEXT, colour TEXT, material TEXT, fit TEXT);
CREATE TABLE style_carry (shortcode TEXT, look INT, audience TEXT, strength TEXT, carries TEXT, translation TEXT, adds TEXT);
CREATE TABLE outfit_photo (outfit_id TEXT, n INT, kind TEXT, file TEXT, shortcode TEXT, look INT, translated INT, source_url TEXT, title TEXT, note TEXT);
CREATE TABLE outfit (id TEXT, n INT, audience TEXT, title TEXT, register TEXT, occasion TEXT, weather TEXT, palette TEXT, pieces TEXT, why TEXT, wear TEXT, sources TEXT, after_piece INT);
"""
PLAN = "# Plan\n\nVersion 2\n\n## 1. First\n\nDo one thing.\n\n---\n\n## 2. Second\n\nThen another.\n\n## 3. Check\n\nWas it good?\n"
NOW = {
    "phases": [{"id": "one", "label": "One", "sections": [1], "marks": [{"id": "went", "label": "Went", "period": "week"}]},
               {"id": "two", "label": "Two", "sections": [2], "marks": []}],
    "always": [{"label": "Help", "section": 2}],
    "review": {"every_days": 14, "section": 3, "questions": [{"id": "good", "text": "Was it good?"}], "decisions": ["keep"]},
}


def picture(fmt="JPEG", size=(40, 60), colour="navy") -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, colour).save(out, fmt)
    return out.getvalue()


@pytest.fixture(scope="module")
def client():
    return TestClient(api.app, raise_server_exceptions=False)


@pytest.fixture(scope="module")
def auth():
    return {"X-API-Key": api_common.current_api_token()}


@pytest.fixture
def workspace(tmp_path, monkeypatch, db):
    for name in ("coat", "boots", "hidden"):
        make_post(db, name)
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'hidden'")
    db._conn.commit()
    (tmp_path / "data").mkdir()
    conn = sqlite3.connect(tmp_path / "data" / "pi.db")
    conn.executescript(SCHEMA)
    conn.execute("INSERT INTO document VALUES ('life_plan', 'Plan', '2', '2026-01-01', ?)", (PLAN,))
    conn.execute("INSERT INTO document VALUES ('life_now', 'now', '', '2026-01-01', ?)", (json.dumps(NOW),))
    conn.execute("INSERT INTO question VALUES ('L1', 'life', 1, 'Days', 'When do you get up?', 'open', '')")
    conn.execute("INSERT INTO question VALUES ('S1', 'style', 2, 'You', 'What size?', 'partly', 'a size medium')")
    conn.execute("INSERT INTO wardrobe_piece VALUES ('grey-trousers', 1, 'Grey trousers')")
    conn.execute("INSERT INTO recheck VALUES ('c1', 'Walk after meals.', 'yes', '', 'mostly_supported', 'yes', 'Walk.', 'Trials agree.', 1, 'Opened the trial.')")
    conn.execute("INSERT INTO worth VALUES ('c1', 'do_with_change', 'Walk after meals.', 'post-meal walking', 'Ten minutes is enough.', '', 'Walk ten minutes after lunch.', 'Lower blood sugar after the meal.', 'Trials agree.', 'moderate', 'third', 'Opened it.')")
    conn.execute("INSERT INTO worth_source VALUES ('c1', 1, 'https://example.org/walk', 'A walking trial', 2022, 'Yes.', 1)")
    conn.execute("INSERT INTO practice VALUES ('p1', 'Walk', 'low', 'habit')")
    conn.execute("INSERT INTO practice_final VALUES ('p1', 'body', 'keep', 'Walk daily.', '', 'moderate', '[\"c1\"]', 'It helps.', NULL)")
    conn.executemany("INSERT INTO practice_post VALUES ('p1', ?)", [("coat",), ("hidden",)])
    conn.execute("INSERT INTO claim VALUES ('c1', 'body', 'Walking helps.', 'walk')")
    conn.execute("INSERT INTO factcheck VALUES ('c1', 'supported', 'It does.', 'Walk.', 'high', 'none', 'yes')")
    conn.execute("INSERT INTO factcheck_source VALUES ('c1', 1, 'https://example.org', 'A trial', 2020, 'trial', 'Yes.', 1)")
    conn.executemany("INSERT INTO claim_post VALUES ('c1', ?)", [("boots",), ("hidden",)])
    for name in ("coat", "hidden"):
        conn.execute("INSERT INTO style_record VALUES (?, 'outfit_reference', 'man', 's', '[]', '', '[]', '', '', '[\"sheet_1.jpg\"]')", (name,))
        conn.execute("INSERT INTO style_look VALUES (?, 1, '0:01', 'man', '[\"navy\"]', 'long', 3, 'cold', '[\"ivy\"]', '')", (name,))
        conn.execute("INSERT INTO style_garment VALUES (?, 1, 'outer', 'coat', 'navy', 'wool', 'long')", (name,))
        frames = tmp_path / "style" / "frames" / name
        frames.mkdir(parents=True)
        (frames / "sheet_1.jpg").write_bytes(picture())
    conn.execute("INSERT INTO style_carry VALUES ('coat', 1, 'women', 'strong', 'Navy wool, worn long.', 'A long navy coat over a pale knit.', '')")
    sources = json.dumps([{"shortcode": "coat", "look": 1, "translated": False, "note": "the long navy coat"}, {"shortcode": "hidden", "look": 1, "translated": True, "note": "x"}])
    pieces = json.dumps([{"slot": "outer", "item": "long coat", "colour": "navy", "hex": "#1f2a44", "plan": None}])
    conn.execute("INSERT INTO outfit VALUES ('m-01', 1, 'men', 'Navy coat', 'Ivy', 'everyday', '[\"cool\"]', '[]', ?, 'It is yours.', 'Open.', ?, 0)", (pieces, sources))
    photos = tmp_path / "style" / "outfits" / "photos" / "m-01"
    photos.mkdir(parents=True)
    for n, (kind, name, post, url) in enumerate([("web", "web_1.jpg", None, "https://www.example.org/look"), ("saved", "saved_coat_1.jpg", "coat", None), ("saved", "saved_hidden_1.jpg", "hidden", None)], 1):
        conn.execute("INSERT INTO outfit_photo VALUES ('m-01', ?, ?, ?, ?, 1, 0, ?, 'A coat', 'A long navy coat on a man.')", (n, kind, name, post, url))
        (photos / name).write_bytes(picture())
    (photos / "web_9.jpg").write_bytes(picture())   # on disk but not listed
    conn.commit()
    conn.close()
    monkeypatch.setenv("PERSONAL_DIR", str(tmp_path))
    return tmp_path


def test_without_a_workspace_nothing_is_served_or_written(client, auth, monkeypatch, tmp_path):
    monkeypatch.delenv("PERSONAL_DIR", raising=False)
    assert client.get("/personal/status", headers=auth).json() == {"success": True, "available": False}
    assert client.get("/personal/life/now", headers=auth).status_code == 404
    assert client.post("/personal/feedback", headers=auth, json={"section": "life", "kind": "note", "note": "x"}).status_code == 404
    # A folder without results is not a workspace: no feedback file may appear in it.
    monkeypatch.setenv("PERSONAL_DIR", str(tmp_path))
    assert client.post("/personal/uploads", headers=auth, files={"files": ("a.jpg", picture(), "image/jpeg")}).status_code == 404
    assert list(tmp_path.iterdir()) == []


def test_every_route_needs_the_token(client, workspace):
    for path in ("/personal/status", "/personal/life/now", "/personal/style/references", "/personal/uploads",
                 "/personal/style/frames/coat/sheet_1.jpg", "/personal/documents/life_plan"):
        assert client.get(path).status_code == 401, path
    assert client.post("/personal/feedback", json={"section": "life", "kind": "note", "note": "x"}).status_code == 401
    assert client.post("/personal/uploads", files={"files": ("a.jpg", picture(), "image/jpeg")}).status_code == 401


def test_hidden_posts_are_left_out_everywhere(client, auth, workspace):
    practices = client.get("/personal/life/practices", headers=auth).json()
    assert practices["practices"][0]["posts"] == ["coat"] and practices["practices"][0]["name"] == "Walk"
    claims = client.get("/personal/life/claims", headers=auth).json()
    assert claims["claims"][0]["posts"] == ["boots"] and claims["claims"][0]["sources"][0]["opened"] is True
    references = client.get("/personal/style/references", headers=auth).json()["references"]
    assert [r["shortcode"] for r in references] == ["coat"]
    assert references[0]["looks"][0]["garments"][0]["item"] == "coat" and references[0]["looks"][0]["palette"] == ["navy"]
    assert client.get("/personal/style/frames/coat/sheet_1.jpg", headers=auth).status_code == 200
    assert client.get("/personal/style/frames/hidden/sheet_1.jpg", headers=auth).status_code == 404


def test_a_frame_path_cannot_leave_the_frames_folder(client, auth, workspace):
    (workspace / "style" / "frames" / "coat" / "meta.json").write_text("{}")
    for path in ("/personal/style/frames/coat/meta.json", "/personal/style/frames/coat/..%2F..%2F..%2Fdata%2Fpi.db",
                 "/personal/style/frames/..%2Fcoat/sheet_1.jpg"):
        assert client.get(path, headers=auth).status_code == 404, path
    assert personal.frame_path("..", "sheet_1.jpg", lambda s: s) is None
    assert personal.frame_path("coat", "../sheet_1.jpg", lambda s: s) is None


def test_now_follows_the_chosen_step_and_keeps_ticks_and_reviews(client, auth, workspace):
    now = client.get("/personal/life/now", headers=auth).json()["now"]
    assert now["phase"]["id"] == "one" and now["phase"]["text"] == "## 1. First\n\nDo one thing."
    assert now["always"] == [{"label": "Help", "text": "## 2. Second\n\nThen another."}] and now["version"] == "2"

    def send(**body):
        return client.post("/personal/feedback", headers=auth, json={"section": "life", **body})

    assert send(kind="phase", value="two").status_code == 200
    assert send(kind="tick", target="went@2026-W01", value="done").status_code == 200
    assert send(kind="tick", target="went@2026-W02", value="skipped").status_code == 200
    assert send(kind="tick", target="went@2026-W02", value="clear").status_code == 200
    assert send(kind="review", value=json.dumps({"good": "yes"}), note="fine").status_code == 200
    now = client.get("/personal/life/now", headers=auth).json()["now"]
    assert now["phase"]["id"] == "two"
    assert list(now["ticks"]) == ["went@2026-W01"] and now["ticks"]["went@2026-W01"]["value"] == "done"
    assert now["review"]["past"][0]["value"] == {"good": "yes"} and now["review"]["past"][0]["note"] == "fine"
    # Nothing is overwritten: the next session can read what happened in order.
    with sqlite3.connect(workspace / "data" / "feedback.db") as conn:
        assert conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0] == 5


def test_feedback_is_checked_before_it_is_stored(client, auth, workspace):
    def send(**body):
        return client.post("/personal/feedback", headers=auth, json=body).status_code

    assert send(section="life", kind="tick", target="went@2026-W01", value="maybe") == 400
    assert send(section="life", kind="unknown", value="x") == 400
    assert send(section="life", kind="note") == 400
    assert send(section="style", kind="mark", target="../x", value="love") == 400
    assert send(section="work", kind="note", note="x") == 422


def test_answers_and_choices_come_back_with_what_they_belong_to(client, auth, workspace):
    client.post("/personal/feedback", headers=auth, json={"section": "life", "kind": "answer", "target": "L1", "note": "At seven."})
    client.post("/personal/feedback", headers=auth, json={"section": "life", "kind": "practice", "target": "p1", "value": "try_next"})
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "mark", "target": "coat", "value": "love"})
    life = {q["id"]: q for q in client.get("/personal/questions?section=life", headers=auth).json()["questions"]}
    assert life["L1"]["answer"] == "At seven." and life["L1"]["source"] == "research"
    style = {q["id"]: q for q in client.get("/personal/questions?section=style", headers=auth).json()["questions"]}
    assert style["S1"]["answer"] is None and style["S1"]["recorded"] == "a size medium"
    assert client.get("/personal/life/practices", headers=auth).json()["choices"]["p1"]["value"] == "try_next"
    assert client.get("/personal/style/references", headers=auth).json()["marks"]["coat"]["value"] == "love"
    # A post can also be taken out of the references without saying anything about taste.
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "mark", "target": "coat", "value": "not_reference"})
    assert client.get("/personal/style/references", headers=auth).json()["marks"]["coat"]["value"] == "not_reference"


def test_the_general_questions_come_with_the_app_and_name_nobody(client, auth, workspace):
    """The questionnaire is part of a public repository: it suits any user, and
    an answer to it is stored in the workspace, never in the app."""
    questions = client.get("/personal/questions?section=style", headers=auth).json()["questions"]
    general = [q for q in questions if q["source"] == "general"]
    assert len(general) >= 10 and questions[: len(general)] == general
    assert all(q["id"].startswith("style.") and q["heading"] and q["status"] == "open" and q["answer"] is None for q in general)
    text = personal._QUESTIONS_FILE.read_text(encoding="utf-8")
    assert "@" not in text
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "answer", "target": "style.budget", "note": "Not much."})
    budget = next(q for q in client.get("/personal/questions?section=style", headers=auth).json()["questions"] if q["id"] == "style.budget")
    assert (budget["answer"], budget["status"]) == ("Not much.", "answered")
    assert "Not much." not in personal._QUESTIONS_FILE.read_text(encoding="utf-8")


def test_outfits_follow_the_saved_choice_and_hide_what_may_not_be_shown(client, auth, workspace):
    data = client.get("/personal/style/outfits", headers=auth).json()
    assert data["outfits_for"] == "both"
    outfit = data["outfits"][0]
    assert outfit["pieces"][0]["hex"] == "#1f2a44" and outfit["weather"] == ["cool"]
    # The hidden post is not named as a source, and the shown one brings its contact sheet.
    assert outfit["sources"] == [{"shortcode": "coat", "look": 1, "translated": False, "note": "the long navy coat", "sheet": "sheet_1.jpg"}]
    assert client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "outfits_for", "value": "everyone"}).status_code == 400
    assert client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "outfits_for", "value": "men"}).status_code == 200
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "outfit", "target": "m-01", "value": "wear"})
    data = client.get("/personal/style/outfits", headers=auth).json()
    assert data["outfits_for"] == "men" and data["marks"]["m-01"]["value"] == "wear"
    # A look worn by one gender says what it gives to clothes for the other.
    look = client.get("/personal/style/references", headers=auth).json()["references"][0]["looks"][0]
    assert look["carry"] == {"audience": "women", "carries": "Navy wool, worn long.", "translation": "A long navy coat over a pale knit."}


def test_the_buying_list_and_the_second_look_are_served(client, auth, workspace):
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "piece", "target": "grey-trousers", "value": "found"})
    pieces = client.get("/personal/style/pieces", headers=auth).json()
    # A workspace made before products existed still works: the piece simply has none.
    assert pieces["pieces"] == [{"id": "grey-trousers", "n": 1, "title": "Grey trousers", "what": None, "products": [], "links": []}]
    assert pieces["found"]["grey-trousers"]["value"] == "found"
    claim = client.get("/personal/life/claims", headers=auth).json()["claims"][0]
    assert claim["verdict"] == "supported" and claim["second"]["verdict"] == "mostly_supported" and claim["second"]["judged"] is True
    # Whether the thing is worth doing comes with it, with the sources read for the practice itself.
    assert claim["worth"]["rating"] == "do_with_change" and claim["worth"]["basis"] == "third"
    assert claim["worth"]["sources"] == [{"url": "https://example.org/walk", "title": "A walking trial", "year": 2022, "says": "Yes.", "opened": True}]


def test_pictures_are_stored_once_under_a_made_up_name(client, auth, workspace):
    jpeg, png = picture(), picture("PNG", colour="tan")
    files = [("files", ("../../evil.jpg", jpeg, "image/jpeg")), ("files", ("look.png", png, "image/png")),
             ("files", ("again.jpg", jpeg, "image/jpeg")), ("files", ("notes.jpg", b"<script>alert(1)</script>", "image/jpeg")),
             ("files", ("anim.gif", picture("GIF"), "image/gif"))]
    results = client.post("/personal/uploads", headers=auth, files=files, data={"note": "the coat", "kind": "reference"}).json()["results"]
    assert [("error" in r, r.get("duplicate")) for r in results] == [(False, False), (False, False), (False, True), (True, None), (True, None)]
    assert results[2]["id"] == results[0]["id"]

    stored = sorted(p.name for p in (workspace / "data" / "uploads").iterdir())
    assert stored == sorted([f"{results[0]['id']}.jpg", f"{results[1]['id']}.png"])
    listed = client.get("/personal/uploads", headers=auth).json()["uploads"]
    assert {u["original_name"] for u in listed} == {"evil.jpg", "look.png"}
    assert all(u["note"] == "the coat" and u["analysed_at"] is None and (u["width"], u["height"]) == (40, 60) for u in listed)

    served = client.get(f"/personal/uploads/{results[1]['id']}/file", headers=auth)
    assert served.status_code == 200 and served.headers["content-type"] == "image/png" and served.content == png
    assert client.get("/personal/uploads/..%2Fpi.db/file", headers=auth).status_code == 404


def test_a_changed_note_is_read_again_and_a_deleted_picture_is_gone(client, auth, workspace):
    upload_id = client.post("/personal/uploads", headers=auth, files={"files": ("a.webp", picture("WEBP"), "image/webp")}).json()["results"][0]["id"]
    with sqlite3.connect(workspace / "data" / "feedback.db") as conn:
        conn.execute("UPDATE upload SET analysed_at = '2026-01-01', analysis = 'wide trousers'")

    assert client.patch(f"/personal/uploads/{upload_id}", headers=auth, json={"kind": "own"}).status_code == 200
    assert client.get("/personal/uploads?kind=own", headers=auth).json()["uploads"][0]["analysed_at"] == "2026-01-01"
    assert client.patch(f"/personal/uploads/{upload_id}", headers=auth, json={"note": "I like the shoulders"}).status_code == 200
    changed = client.get("/personal/uploads", headers=auth).json()["uploads"][0]
    assert changed["note"] == "I like the shoulders" and changed["analysed_at"] is None and changed["kind"] == "own"
    assert client.patch("/personal/uploads/nope", headers=auth, json={"note": "x"}).status_code == 404

    assert client.delete(f"/personal/uploads/{upload_id}", headers=auth).status_code == 200
    assert client.delete(f"/personal/uploads/{upload_id}", headers=auth).status_code == 404
    assert list((workspace / "data" / "uploads").iterdir()) == []
    assert client.get(f"/personal/uploads/{upload_id}/file", headers=auth).status_code == 404


def test_a_picture_that_is_too_large_is_refused(workspace, monkeypatch):
    monkeypatch.setattr(personal, "MAX_UPLOAD_BYTES", 100)
    with pytest.raises(personal.Refused):
        personal.add_upload(picture())
    assert not (workspace / "data" / "uploads").exists()


def test_the_app_database_is_never_written(client, auth, workspace, db):
    before = db._conn.execute("SELECT total_changes()").fetchone()[0]
    client.get("/personal/style/references", headers=auth)
    client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "note", "note": "more brown"})
    client.post("/personal/uploads", headers=auth, files={"files": ("a.jpg", picture(), "image/jpeg")})
    assert db._conn.execute("SELECT total_changes()").fetchone()[0] == before


def test_the_buying_list_carries_products_pictures_and_shop_links(client, auth, workspace):
    conn = sqlite3.connect(workspace / "data" / "pi.db")
    conn.executescript("""
        DROP TABLE wardrobe_piece;
        CREATE TABLE wardrobe_piece (id TEXT, n INT, title TEXT, what TEXT);
        CREATE TABLE wardrobe_product (piece_id TEXT, n INT, store TEXT, title TEXT, url TEXT, price TEXT, image TEXT, second_hand INT, opened INT, note TEXT);
        CREATE TABLE wardrobe_link (piece_id TEXT, n INT, store TEXT, url TEXT);
        INSERT INTO wardrobe_piece VALUES ('grey-trousers', 1, 'Grey trousers', 'High rise.');
        INSERT INTO wardrobe_product VALUES ('grey-trousers', 1, 'A shop', 'Wool trousers', 'https://www.example.org/p/1', '900', '1.jpg', 0, 1, 'Pleated.');
        INSERT INTO wardrobe_product VALUES ('grey-trousers', 2, 'A shop', 'Bad link', 'javascript:alert(1)', NULL, NULL, 1, 0, NULL);
        INSERT INTO wardrobe_link VALUES ('grey-trousers', 1, 'A shop', 'https://www.example.org/search?q=grey');
        INSERT INTO wardrobe_link VALUES ('grey-trousers', 2, 'A file', 'file:///etc/passwd');
    """)
    pieces = json.dumps([{"slot": "outer", "item": "long coat", "colour": "navy", "hex": "#1f2a44", "plan": None,
                          "buy": [{"store": "A shop", "url": "https://www.example.org/search?q=coat"}, {"store": "No", "url": "javascript:alert(1)"}]}])
    conn.execute("UPDATE outfit SET pieces = ? WHERE id = 'm-01'", (pieces,))
    conn.commit()
    conn.close()
    images = workspace / "style" / "wardrobe" / "images" / "grey-trousers"
    images.mkdir(parents=True)
    for name in ("1.jpg", "2.jpg"):          # 2.jpg is on disk but not listed
        (images / name).write_bytes(picture())

    piece = client.get("/personal/style/pieces", headers=auth).json()["pieces"][0]
    assert piece["what"] == "High rise."
    # Only web addresses are passed on as links.
    assert [(p["title"], p["site"], p["image"], p["opened"], p["second_hand"]) for p in piece["products"]] == [("Wool trousers", "example.org", "1.jpg", True, False)]
    assert piece["links"] == [{"store": "A shop", "url": "https://www.example.org/search?q=grey"}]
    base = "/personal/style/pieces/grey-trousers/images/"
    assert client.get(base + "1.jpg", headers=auth).headers["content-type"] == "image/jpeg"
    for name in ("2.jpg", "..%2F1.jpg", "1.txt"):
        assert client.get(base + name, headers=auth).status_code == 404
    assert client.get("/personal/style/pieces/nobody/images/1.jpg", headers=auth).status_code == 404
    assert client.get(base + "1.jpg").status_code in (401, 403)
    # An outfit's piece says where to buy it, again with web addresses only.
    outfit = client.get("/personal/style/outfits", headers=auth).json()["outfits"][0]
    assert outfit["pieces"][0]["buy"] == [{"store": "A shop", "url": "https://www.example.org/search?q=coat"}]


def test_outfit_photos_are_listed_and_served_only_when_they_may_be_shown(client, auth, workspace):
    data = client.get("/personal/style/outfits", headers=auth).json()
    assert data["view"] == "drawing"
    photos = data["outfits"][0]["photos"]
    assert [(p["kind"], p["file"]) for p in photos] == [("web", "web_1.jpg"), ("saved", "saved_coat_1.jpg")]
    assert photos[0]["site"] == "example.org" and photos[1]["shortcode"] == "coat"
    base = "/personal/style/outfits/m-01/photos/"
    assert client.get(base + "web_1.jpg", headers=auth).headers["content-type"] == "image/jpeg"
    assert client.get(base + "saved_coat_1.jpg", headers=auth).status_code == 200
    for name in ("saved_hidden_1.jpg", "web_9.jpg", "photos.json", "..%2Fweb_1.jpg"):
        assert client.get(base + name, headers=auth).status_code == 404
    assert client.get("/personal/style/outfits/nobody/photos/web_1.jpg", headers=auth).status_code == 404
    assert client.get(base + "web_1.jpg").status_code in (401, 403)
    assert client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "outfit_view", "value": "film"}).status_code == 400
    assert client.post("/personal/feedback", headers=auth, json={"section": "style", "kind": "outfit_view", "value": "photos"}).status_code == 200
    assert client.get("/personal/style/outfits", headers=auth).json()["view"] == "photos"

