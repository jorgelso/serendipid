""""Found for you" and the taste list: counting only. No API is ever called."""

from datetime import datetime, timedelta, timezone

import numpy as np
import pytest

from core import app_config
from core.creative import found, ideas, taste

from .conftest import make_post
from .test_creative import clean  # noqa: F401  (autouse: empty tables, own config, no keys)
from .test_ideas import client, idea  # noqa: F401
from .test_look import claim, raw, reading

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
SLIT, SHAPES = "panning with the subject", "footage in shapes"


@pytest.fixture(autouse=True)
def nothing_found(db, clean):  # noqa: F811
    for table in ("creative_finds", "creative_claims", "creative_projects", "creative_rounds", "boards", "board_subcollections", "post_views"):
        db._conn.execute(f"DELETE FROM {table}")
    db._conn.commit()


def vector(*direction):
    v = np.zeros(512, np.float32)
    v[: len(direction)] = direction
    return v.tobytes()


def saved(db, sc, days, *names, role="work", craft="photography", teaches=False, note=(1, 0), styles=()):
    """An analysed post saved `days` before NOW with these shared technique names."""
    make_post(db, sc)
    db.save_creative_scope({sc: (True, None)}, "text")
    record = {**raw([claim("c")]), "shortcode": sc, "prompt_version": 4, "role": role, "disciplines": [craft],
              "techniques": [{"name": n, "evidence": sc, "basis": "seen", "where": {}} for n in names]}
    record["look_and_feel"] = {"moods": [], "themes": [], "styles": [{"name": s, "shown_by": "x", "basis": "seen", "where": {}} for s in styles]}
    db.save_creative_record(record, "m", 0.03)
    for n in names:
        db._conn.execute("UPDATE creative_statements SET technique = ?, teaches = ?, embedding = ? WHERE shortcode = ? AND text = ?",
                         (n, teaches, vector(*note), sc, f"{n}: {sc}"))
    db._conn.execute("UPDATE analyses SET date_saved = ? WHERE shortcode = ?", ((NOW - timedelta(days=days)).isoformat(), sc))
    db._conn.commit()


def kinds(db, now=NOW):
    return [(f["kind"], f["technique"], f["posts"]) for f in found.candidates(db, now)]


def test_a_tutorial_for_something_new(db):
    saved(db, "new", 3, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    saved(db, "shows", 300, SLIT, role="tutorial")
    assert kinds(db) == [("teaches", SLIT, ["new", "how"])], "a tutorial that only uses it does not count"


def test_a_tutorial_must_be_about_the_same_thing(db):
    saved(db, "new", 3, SLIT)
    saved(db, "far", 300, SLIT, role="tutorial", teaches=True, note=(0.5, 1))
    saved(db, "drawn", 300, SLIT, role="tutorial", teaches=True, craft="drawing_painting")
    saved(db, "old", 100, SLIT)
    assert kinds(db) == []
    db.set_creative_reference("old", True)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    assert [f["posts"] for f in found.candidates(db, NOW)] == [["old", "how"], ["new", "how"]], "what they like comes first"


def test_a_technique_in_several_crafts(db):
    for n, craft in enumerate(["photography", "filmmaking", "graphic_design", "filmmaking", "editing"]):
        saved(db, f"w{n}", 100, SHAPES, craft=craft)
    (only,) = found.candidates(db, NOW)
    assert only["facts"]["works"] == 5 and set(only["facts"]["crafts"][:2]) == {"photography", "graphic_design"}, "not video first"
    db.set_statement_wrong("w0", "technique", f"{SHAPES}: w0", True)
    assert kinds(db) == [], "a note marked as wrong is not counted"


def test_only_the_name_in_common_is_not_enough(db):
    for n, craft in enumerate(["photography", "filmmaking", "graphic_design", "journaling_print_paper", "editing"]):
        saved(db, f"w{n}", 100, SHAPES, craft=craft, note=[float(n == i) for i in range(5)])
    assert kinds(db) == []


def test_basic_and_very_common_techniques_say_nothing(db):
    for n in range(40):
        saved(db, f"w{n}", 100, "letterbox", *([SHAPES] if n < 8 else []), craft=["photography", "filmmaking", "graphic_design"][n % 3])
    assert kinds(db) == []


def test_something_forgotten_needs_something_they_like(db):
    saved(db, "old", 300, SLIT, styles=["lomography"])
    saved(db, "new", 3, SLIT, styles=["lomography"])
    for n in range(60):
        saved(db, f"x{n}", 100)
    assert kinds(db) == []
    db.set_creative_reference("new", True)
    assert kinds(db) == [("forgotten", SLIT, ["old", "new"])]
    db.log_post_view("old")
    assert kinds(db) == [], "opened since: not forgotten"


def test_what_they_save_more_often(db):
    for n in range(60):
        saved(db, f"x{n}", 100)
    for n in range(20):
        saved(db, f"y{n}", 5, *([SLIT] if n < 5 else []))
    (only,) = found.candidates(db, NOW)
    assert only["kind"] == "rising" and only["facts"] == {"lately": 5, "of": 20, "before": 0, "of_before": 60} and len(only["posts"]) == 4


def test_a_week_and_never_twice(client, db):  # noqa: F811
    saved(db, "new", 3, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    (first,) = found.this_week(db, NOW)
    assert found.this_week(db, NOW + timedelta(days=6)) == [first]
    assert found.this_week(db, NOW + timedelta(days=100)) == [first], "nothing new is good enough"
    got = client.get("/creative/found").json()
    assert [f["id"] for f in got["week"]] == [first["id"]] and got["kept"] == []
    assert client.post(f"/creative/found/{first['id']}", json={"answer": "kept"}).status_code == 200
    assert db.get_creative_liked() == {"new": 2, "how": 2}
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'how'")
    assert client.get("/creative/found").json()["week"] == [], "a hidden post is not shown"
    assert client.post("/creative/found/999", json={"answer": "kept"}).status_code == 404
    assert client.post(f"/creative/found/{first['id']}", json={"answer": "great"}).status_code == 422


def test_a_dismissed_technique_does_not_come_back(db):
    saved(db, "new", 3, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    (first,) = found.this_week(db, NOW)
    db.answer_creative_find(first["id"], "dismissed")
    later = NOW + timedelta(days=100)
    saved(db, "new2", -97, SLIT)
    saved(db, "how2", 300, SLIT, role="tutorial", teaches=True)
    assert kinds(db, later) == []
    db.answer_creative_find(first["id"], None)
    assert kinds(db, later) == [("teaches", SLIT, ["new2", "how2"])]


def test_a_kind_nobody_keeps_takes_a_break(db):
    saved(db, "new", 3, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    old = [{"kind": "teaches", "key": str(n), "technique": "t", "posts": [], "facts": {}} for n in range(found.ENOUGH_ANSWERS)]
    db.add_creative_finds(old, (NOW - timedelta(days=100)).isoformat())
    for f in db.get_creative_finds():
        db.answer_creative_find(f["id"], "dismissed")
    db.set_creative_reference("new", True)
    assert kinds(db) == [] and [k for k, *_ in kinds(db, NOW + found.PAUSE)] == ["teaches"], "a break, not the end"
    for f in db.get_creative_finds()[:2]:
        db.answer_creative_find(f["id"], "kept")
    assert len(kinds(db)) == 1


def test_no_more_than_three_and_no_post_twice():
    def find(kind, *posts, technique="t"):
        return {"kind": kind, "technique": technique, "posts": list(posts)}
    options = [find("teaches", "a", "b", technique="1"), find("across", "b", "c", technique="2"), find("across", "d", "e", technique="3"),
               find("rising", "f", technique="1"), find("forgotten", "g", "h", technique="4")]
    assert found.choose(options, []) == [options[0], options[2], options[4]]
    assert found.choose(options, [find("teaches"), find("across")])[0] == options[4], "kinds that were not shown lately go first"


def test_moodboards_only_change_the_order(client, db):  # noqa: F811
    saved(db, "a", 100, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    db.create_board("b1", "Mine", "x")
    db.add_post_to_board("b1", "a")
    db.create_board(db.TRUSTED_AUTHORS_BOARD_ID, "Trusted", "x")
    saved(db, "b", 100)
    db.add_post_to_board(db.TRUSTED_AUTHORS_BOARD_ID, "b")
    assert taste.liked(db) == {"a": 1}, "the board that fills itself says nothing"
    assert kinds(db) == [], "being on a board is no reason to show a post"
    assert client.get("/creative/taste").json()["liked"] == 0
    assert client.post("/creative/boards", json={"use": False}).status_code == 200
    assert taste.liked(db) == {} and app_config.creative_use_boards() is False


def test_a_claim_is_only_used_after_an_answer(client, db):  # noqa: F811
    for n in range(40):
        saved(db, f"p{n}", 100, craft="craft" if n < 10 else "photography")
    for n in range(8):
        db.set_creative_reference(f"p{n}", True)
    (counted,) = client.get("/creative/taste").json()["claims"]
    assert (counted["name"], counted["liked"], counted["library"], counted["of"]) == ("craft:craft", 8, 10, 40)
    assert taste.for_prompt(db) == ""
    assert client.post("/creative/taste", json={"name": "craft:photography", "answer": "yes"}).status_code == 404, "never counted"
    client.post("/creative/taste", json={"name": "craft:craft", "answer": "yes"})
    client.post("/creative/taste", json={"text": " Quiet films "})
    assert 'say they like: ["Quiet films", "craft"]' in taste.for_prompt(db)
    mine, theirs = client.get("/creative/taste").json()["claims"]
    assert client.patch(f"/creative/taste/{theirs['id']}", json={"answer": "no"}).status_code == 200
    assert client.patch(f"/creative/taste/{mine['id']}", json={"text": "Slow films"}).status_code == 200
    assert taste.for_prompt(db).count("\n") == 2 and 'not what they like: ["craft"]' in taste.for_prompt(db)
    assert client.delete(f"/creative/taste/{mine['id']}").status_code == 200
    assert client.post("/creative/taste", json={}).status_code == 400
    assert client.post("/creative/taste", json={"text": "  "}).status_code == 422


def test_notes_from_outside_the_app_wait_for_an_answer(db):
    saved(db, "a", 100)
    claim_id = db.save_creative_claim(text="Paper", source="manual", posts=["a"])
    assert taste.for_prompt(db) == "" and taste.liked(db) == {"a": 2}
    db.update_creative_claim(claim_id, answer="no")
    assert taste.liked(db) == {} and "not what they like" in taste.for_prompt(db)


def test_choices_come_back_from_a_backup(client, db):  # noqa: F811
    saved(db, "new", 3, SLIT)
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    (first,) = found.this_week(db, NOW)
    db.answer_creative_find(first["id"], "kept")
    db.save_creative_claim(text="Paper", posts=["new"])
    db.save_creative_claim(name="mood:calm", source="app", answer="yes", posts=["new"])
    export = client.get("/export").json()
    db._conn.execute("DELETE FROM creative_finds")
    db._conn.execute("DELETE FROM creative_claims")
    db._conn.commit()
    for _ in range(2):
        assert client.post("/import", json=export).status_code == 200
        assert client.get("/export").json()["creative"] == export["creative"]


def test_the_mixed_idea_stops_when_nobody_keeps_it(db):
    request = {"posts": [{"shortcode": "a", "want": ""}], "brief": "", "limit": ""}
    assert ideas.brings_in_another(db) and "idea 3" in ideas._task(request).lower()
    for n in range(ideas.MIXED_ROUNDS):
        round_id = db.start_creative_round(request, "m", 1)
        db.finish_creative_round(round_id, [idea("a", "NEW"), {**idea("a", "b"), "added": ["b"]}])
        if n < 7:
            db.save_creative_project(round_id, 1)
    assert db.creative_mixed_ideas() == {"rounds": 30, "kept": 7} and not ideas.brings_in_another(db)
    assert "no other post" in ideas._task(request, ideas.brings_in_another(db))
    db.save_creative_project(round_id, 1)
    assert ideas.brings_in_another(db)


def test_a_backup_brings_nothing_older_back(client, db):  # noqa: F811
    saved(db, "a", 100)
    claim_id = db.save_creative_claim(name="mood:calm", source="app", answer="yes", posts=["a"])
    export = client.get("/export").json()
    db.update_creative_claim(claim_id, answer="no")
    assert client.post("/import", json=export).status_code == 200
    assert [c["answer"] for c in db.get_creative_claims()] == ["no"]


def test_an_export_names_no_hidden_post(client, db):  # noqa: F811
    for sc in ("open", "secret"):
        saved(db, sc, 100)
        db.set_creative_reference(sc, True)
        db.set_statement_wrong(sc, "claim", "c", True)
        db.save_creative_scope({sc: (True, None)}, "owner")
    db.save_creative_claim(text="Paper", posts=["open", "secret"])
    db.add_creative_finds([{"kind": "teaches", "key": "secret", "technique": SLIT, "posts": ["open", "secret"], "facts": {}}], NOW.isoformat())
    round_id = db.start_creative_round({"posts": [], "brief": "x", "limit": ""}, "m", 1)
    db.finish_creative_round(round_id, [idea("open", "secret")])
    db.save_creative_project(round_id, 0)
    assert "secret" in client.get("/export").text
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'secret'")
    choices = client.get("/export").json()["creative"]
    assert '"secret"' not in str(choices).replace("'", '"') and choices["references"] == ["open"]
    assert [line["source"] for line in choices["projects"][0]["idea"]["lines"]] == ["open", "HIDDEN"]


def test_a_kept_idea_counts_for_the_posts_they_chose(db):
    for sc in ("mine", "added"):
        saved(db, sc, 100)
    round_id = db.start_creative_round({"posts": [], "brief": "x", "limit": ""}, "m", 1)
    db.finish_creative_round(round_id, [{**idea("mine", "added"), "added": ["added"]}])
    project = db.save_creative_project(round_id, 0)
    db._conn.execute("UPDATE creative_projects SET round_id = NULL WHERE id = ?", (project,))
    assert taste.liked(db) == {"mine": 2}, "also after a backup, which knows no rounds"


def test_a_date_that_is_none_is_left_out(db):
    saved(db, "a", 3, SLIT)
    db._conn.execute("UPDATE analyses SET date_saved = 'last week' WHERE shortcode = 'a'")
    saved(db, "how", 300, SLIT, role="tutorial", teaches=True)
    assert kinds(db) == []
