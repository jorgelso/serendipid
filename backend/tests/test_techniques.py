"""Shared names for techniques. No paid call is made: the vectors are made up."""

import numpy as np
import pytest

from core.creative import search, techniques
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
def meanings(monkeypatch, db):
    """Every meaning gets an axis of its own."""
    asked = []

    def embed_all(db, texts):
        asked.append(texts)
        return [vector(**{t.split(":")[0].replace(" ", "_"): 1}) for t in texts]

    db._conn.execute("DELETE FROM creative_techniques")
    monkeypatch.setattr(search, "embed_all", embed_all)
    return asked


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


def test_without_examples_the_meaning_decides_or_nothing_does(db, meanings):
    post(db, "A", ("Rim of light", vector(backlight=1, other=.3)), ("Something else", vector(backlight=.4, other=1)))
    assert techniques.name_new(db) == 1
    assert names_of(db, "A") == [("backlight", 0, "app"), (None, None, None)]
    assert len(meanings) == 1
    techniques.name_new(db)
    assert len(meanings) == 1, "the meanings are embedded once"


def test_examples_of_a_reader_teach_names_and_none_fits(db, meanings):
    ids = post(db, "A", ("Sun behind them", vector(other=1)), ("Odd thing", vector(silhouette=.5, collage=1)))
    db.save_technique_names([(ids[0], "backlight", False), (ids[1], "", False)], "reader")
    post(db, "B", ("Light from the back", vector(other=1, backlight=.2)), ("Another odd thing", vector(silhouette=.5, collage=1)))
    techniques.name_new(db)
    assert names_of(db, "B")[0] == ("backlight", 0, "app")
    assert names_of(db, "B")[1][0] in (None, "collage")
    db.save_technique_names([(ids[0], "silhouette", True)], "app")
    assert names_of(db, "A")[0] == ("backlight", 0, "reader"), "the app does not replace a reader's name"


def test_a_tutorial_teaches_what_a_step_and_its_summary_are_about(db, meanings):
    light, captions = vector(backlight=1), vector(**{"burned-in_captions": 1})
    post(db, "T", ("Backlight", light), ("Captions", captions), role="tutorial",
         steps=[light, captions], subject=vector(backlight=1, **{"burned-in_captions": 1}))
    post(db, "U", ("Backlight", light), role="tutorial", steps=[vector(other=1)], subject=light)
    post(db, "V", ("Backlight", light), role="tutorial", steps=[light], subject=captions)
    post(db, "W", ("Backlight", light), role="work", steps=[light], subject=light)
    techniques.name_new(db)
    assert [n[:2] for n in names_of(db, "T")] == [("backlight", 1), ("burned-in captions", 0)]
    assert [names_of(db, sc)[0][1] for sc in "UVW"] == [0, 0, 0]


def test_without_a_key_nothing_is_named(db, monkeypatch):
    db._conn.execute("DELETE FROM creative_techniques")
    monkeypatch.setattr(ModelRouter, "_key", lambda self, name: None)
    post(db, "A", ("Backlight", vector(backlight=1)))
    assert techniques.name_new(db) == 0


def test_routes_show_shared_names_and_who_teaches_them(client, auth, db, meanings):  # noqa: F811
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
