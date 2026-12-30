"""Shared names for techniques. No paid call is made: the model's answers and the vectors are made up."""

import json

import numpy as np
import pytest

from core.creative import claude, search, techniques
from core.model_router import ModelRouter
from .test_creative import auth, clean, client, store  # noqa: F401

NAMES = list(techniques.MEANINGS)


def vector(**parts):
    """A vector with these amounts on the axes of the shared names; `other` is an axis of its own."""
    v = np.zeros(search.SIZE, np.float32)
    for name, amount in parts.items():
        v[search.SIZE - 1 if name == "other" else NAMES.index(name.replace("_", " "))] = amount
    return v.tobytes()


@pytest.fixture
def named(monkeypatch):
    """The model gives each note the name in `named.names`, or none; the posts it was asked about are in `named.asked`."""
    class Model:
        names, taught, asked, stop = {}, set(), [], "end_turn"

    def send(request, key, resend=True):
        given = json.loads(request["messages"][0]["content"])
        Model.asked.append(given)
        notes = [{"number": int(n), "name": Model.names.get(text.split(":")[0], "none"), "teaches": text.split(":")[0] in Model.taught}
                 for n, text in given["notes"].items()]
        return {"stop_reason": Model.stop, "usage": {"input_tokens": 1000, "output_tokens": 100},
                "content": [{"type": "text", "text": json.dumps({"notes": notes})}]}

    Model.names, Model.taught, Model.asked = {}, set(), []
    monkeypatch.setattr(ModelRouter, "_key", lambda self, name: "key")
    monkeypatch.setattr(claude, "send", send)
    return Model


def post(db, shortcode, *found, role="work", steps=(), subject=vector(other=1)):
    """A post with techniques [(text, vector)], the vectors of its steps and of its summary."""
    where = {"t": [1.0], "slide": [], "quote": "", "measure": ""}
    store(db, shortcode, ["A claim"], role=role,
          techniques=[{"name": text, "evidence": "seen", "basis": "seen", "where": where} for text, _ in found],
          how_to_make={"steps": [{"step": f"Step {i}", "basis": "seen", "where": where} for i, _ in enumerate(steps)],
                       "needs": [], "unknown": []})
    rows = db._conn.execute("SELECT id, kind FROM creative_statements WHERE shortcode = ? AND kind IN ('technique', 'step', 'one_line') "
                            "ORDER BY id", (shortcode,)).fetchall()
    ids = {kind: [i for i, k in rows if k == kind] for kind in ("technique", "step", "one_line")}
    db.save_statement_embeddings([*zip(ids["technique"], (v for _, v in found)), *zip(ids["step"], steps),
                                  (ids["one_line"][0], subject)])
    return ids["technique"]


def names_of(db, shortcode):
    return [tuple(r) for r in db._conn.execute(
        "SELECT technique, teaches, technique_by FROM creative_statements WHERE shortcode = ? AND kind = 'technique' "
        "ORDER BY id", (shortcode,))]


def test_a_note_gets_a_name_of_the_list_or_none_and_is_paid_for_once(db, named):
    post(db, "A", ("Rim of light", vector()), ("Odd thing", vector()), ("Made up", vector()))
    named.names = {"Rim of light": "backlight", "Made up": "a name that is not on the list"}
    assert techniques.name_new(db) == 1
    assert names_of(db, "A") == [("backlight", 0, "app"), ("", 0, "app"), ("", 0, "app")]
    assert techniques.name_new(db) == 0 and len(named.asked) == 1
    assert [tuple(r) for r in db._conn.execute("SELECT shortcode, model FROM creative_spend WHERE what = 'names'")] == [("A", techniques.MODEL)]


def test_the_app_does_not_replace_a_readers_name(db, named):
    ids = post(db, "A", ("Sun behind them", vector()), ("Another", vector()))
    db.save_technique_names([(ids[0], "backlight", False)], "reader")
    named.names = {"Sun behind them": "silhouette", "Another": "silhouette"}
    techniques.name_new(db)
    assert names_of(db, "A") == [("backlight", 0, "reader"), ("silhouette", 0, "app")]
    assert list(named.asked[0]["notes"].values()) == ["Another: seen"], "only what has no name is asked"


def test_only_a_tutorial_teaches_and_never_its_own_form(db, named):
    form = next(iter(techniques.FORM))
    named.names, named.taught = {"Backlight": "backlight", "Form": form}, {"Backlight", "Form"}
    post(db, "T", ("Backlight", vector()), ("Form", vector()), role="tutorial", steps=[vector()])
    post(db, "W", ("Backlight", vector()), role="work")
    techniques.name_new(db)
    assert [n[:2] for n in names_of(db, "T")] == [("backlight", 1), (form, 0)]
    assert names_of(db, "W")[0][1] == 0
    assert {tuple(a["steps"]) for a in named.asked} == {("Step 0",), ()}


def test_what_fails_is_named_later(db, named, monkeypatch):
    post(db, "A", ("Backlight", vector()))
    named.names, named.stop = {"Backlight": "backlight"}, "max_tokens"
    assert techniques.name_new(db) == 0 and names_of(db, "A") == [(None, None, None)]
    named.stop = "end_turn"
    monkeypatch.setattr(techniques.app_config, "creative_monthly_limit_usd", lambda: 0)
    assert techniques.name_new(db) == 0 and len(named.asked) == 1, "nothing is asked past the monthly limit"
    monkeypatch.undo()


def test_a_post_that_is_hidden_or_not_in_the_library_is_never_sent(db, named, monkeypatch):
    for sc in ("HIDDEN", "OUT", "LATE"):
        post(db, sc, ("Backlight", vector()))
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'HIDDEN'")
    db._conn.execute("UPDATE creative_posts SET in_scope = 0 WHERE shortcode = 'OUT'")
    assert [p["shortcode"] for p in db.get_unnamed_techniques()] == ["LATE"]
    waiting = db.get_unnamed_techniques()
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'LATE'")
    monkeypatch.setattr(db, "get_unnamed_techniques", lambda: waiting)
    assert techniques.name_new(db) == 0 and named.asked == []


def test_without_a_key_nothing_is_named(db, monkeypatch):
    monkeypatch.setattr(ModelRouter, "_key", lambda self, name: None)
    post(db, "A", ("Backlight", vector(backlight=1)))
    assert techniques.name_new(db) == 0


def test_routes_show_shared_names_and_who_teaches_them(client, auth, db):  # noqa: F811
    (work,) = post(db, "W", ("Sun behind them", vector(backlight=1)))
    (unlike,) = post(db, "UNLIKE", ("A lamp in the back", vector(backlight=.3, other=1)))
    near, far = post(db, "NEAR", ("Shoot into the sun", vector(backlight=1, other=.1))), post(
        db, "FAR", ("Light a rim", vector(backlight=1, other=1)))
    db.save_technique_names([(work, "backlight", False), (near[0], "backlight", True), (far[0], "backlight", True),
                             (unlike, "backlight", True)], "reader")

    entry = {p["shortcode"]: p for p in client.get("/creative/library", headers=auth).json()["posts"]}["W"]
    assert entry["techniques"] == ["backlight"]
    found = client.get("/creative/posts/W", headers=auth).json()["post"]["techniques"]
    assert found == [{"text": "Sun behind them: seen", "name": "backlight", "posts": 4, "teachers": ["NEAR", "FAR"]}], \
        "a teacher whose note means something else is left out"
    (group,) = client.get("/creative/techniques", headers=auth).json()["groups"]
    assert group["group"] == "Light"
    assert group["techniques"] == [{"name": "backlight", "what": techniques.MEANINGS["backlight"], "posts": 4, "taught": 3}]

    client.post("/creative/posts/NEAR/wrong", headers=auth, json={"kind": "technique", "text": "Shoot into the sun: seen"})
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'FAR'")
    found = client.get("/creative/posts/W", headers=auth).json()["post"]["techniques"]
    assert found[0]["posts"] == 2 and found[0]["teachers"] == []
    assert client.get("/creative/techniques").status_code == 401


def test_every_shared_name_has_one_meaning():
    listed = [name for group in techniques.GROUPS.values() for name in group]
    assert len(listed) == len(set(listed)) and all(techniques.MEANINGS.values())
