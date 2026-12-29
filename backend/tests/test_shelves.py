"""Sorting posts onto the Creativity section's Style and Recommendations shelves. The model is always mocked."""

import json
import time

import pytest
from fastapi.testclient import TestClient

import api
import api_common
import routes.creative
from core import app_config
from core.creative import shelves
from core.model_router import ModelRouter

from .conftest import make_post


@pytest.fixture(scope="module")
def client():
    return TestClient(api.app, raise_server_exceptions=False)


@pytest.fixture(scope="module")
def auth():
    return {"X-API-Key": api_common.current_api_token()}


@pytest.fixture(autouse=True)
def empty_shelves(db):
    db._conn.execute("DELETE FROM post_shelves")
    db._conn.commit()


@pytest.fixture
def model(monkeypatch):
    """Answers every batch with `answers` (default "none") and records the ids it was sent."""
    state = {"answers": {}, "sent": []}

    def fake(self, model_id, prompt, **kwargs):
        assert model_id == shelves.SHELVES_MODEL
        ids = [p["id"] for p in json.loads(prompt.split("POSTS:\n")[1])]
        state["sent"] += ids
        return json.dumps({"posts": [{"id": i, "shelf": "none", **state["answers"].get(i, {})} for i in ids]})

    monkeypatch.setattr(ModelRouter, "_openai_text", fake)
    return state


def answer(*entries):
    return json.dumps({"posts": list(entries)})


def test_valid_answers_are_kept_and_normalised():
    text = "```json\n" + answer(
        {"id": "A", "shelf": "style", "kind": "movie", "medium": "book"},
        {"id": "B", "shelf": "recommendation", "kind": "movie", "medium": "film"},
        {"id": "C", "shelf": "recommendation", "kind": "other", "medium": " Book "},
        {"id": "D", "shelf": "none"},
    ) + "\n```"
    assert shelves.parse_answer(text, ["A", "B", "C", "D", "E"]) == {
        "A": {"shelf": "style", "kind": None, "medium": None},
        "B": {"shelf": "recommendation", "kind": "movie", "medium": None},
        "C": {"shelf": "recommendation", "kind": "other", "medium": "book"},
        "D": {"shelf": "none", "kind": None, "medium": None},
    }


@pytest.mark.parametrize("entry", [
    {"id": "UNKNOWN", "shelf": "style"},
    {"id": ["A"], "shelf": "style"},
    {"id": "A", "shelf": "fashion"},
    {"id": "A"},
    {"id": "A", "shelf": "recommendation"},
    {"id": "A", "shelf": "recommendation", "kind": "film"},
    {"id": "A", "shelf": "recommendation", "kind": "other"},
    {"id": "A", "shelf": "recommendation", "kind": "other", "medium": "<b>book</b>"},
    "A",
])
def test_invalid_entries_are_dropped(entry):
    assert shelves.parse_answer(answer(entry), ["A"]) == {}


@pytest.mark.parametrize("text", ["", "sorry", "{not json}", "[]", '{"posts": "A"}', '{"other": []}'])
def test_unusable_answers_sort_nothing(text):
    assert shelves.parse_answer(text, ["A"]) == {}


def test_a_late_mention_of_substack_reaches_the_model():
    post = {"shortcode": "A", "title": "On awe", "category": "", "tags": "", "caption": None,
            "summary": "An essay. " * 200 + "Read the rest on my Substack, link in bio."}
    sent = json.loads(shelves.build_prompt([post, {**post, "summary": "An essay."}]).split("POSTS:\n")[1])
    assert "Read the rest on my Substack, link in bio." in sent[0]["about_substack"][0]
    assert "about_substack" not in sent[1]


def test_hidden_and_sensitive_posts_are_never_sent_or_returned(client, auth, db, model, monkeypatch):
    for code in ("SHELFOK", "SHELFHID", "SHELFSENS"):
        make_post(db, code)
        model["answers"][code] = {"shelf": "style"}
    db.delete_post("SHELFHID")
    monkeypatch.setattr(app_config, "sensitive_folders", lambda: {"private"})
    db.upsert_collection("private_folder", "Private", "x", ["SHELFSENS"])
    # Even when the backend shows sensitive posts elsewhere.
    monkeypatch.setenv("SERENDIPID_SHOW_SENSITIVE", "1")

    shelves.sort_posts(db, db.get_unsorted_posts())
    assert "SHELFOK" in model["sent"]
    assert "SHELFHID" not in model["sent"] and "SHELFSENS" not in model["sent"]
    assert db.count_unsorted_posts() == 0

    # Sorted first, hidden or moved to a sensitive folder afterwards.
    db.save_shelves({c: {"shelf": "style", "kind": None, "medium": None} for c in ("SHELFHID", "SHELFSENS")}, "m")
    body = client.get("/creative/shelves", headers=auth).json()
    assert [s["shortcode"] for s in body["shelves"]] == ["SHELFOK"]


def test_manual_rows_are_never_overwritten(db, model):
    make_post(db, "SHELFMAN")
    db._conn.execute("INSERT INTO post_shelves (shortcode, shelf, source) VALUES ('SHELFMAN', 'style', 'manual')")
    db._conn.commit()
    shelves.sort_posts(db, db.get_unsorted_posts())
    assert "SHELFMAN" not in model["sent"]
    db.save_shelves({"SHELFMAN": {"shelf": "none", "kind": None, "medium": None}}, "m")
    assert [s["shortcode"] for s in db.get_shelved_posts()] == ["SHELFMAN"]


def test_skipped_posts_and_failed_batches_stay_unsorted(db, monkeypatch):
    for i in range(4):
        make_post(db, f"SHELFSKIP{i}")
    monkeypatch.setattr(shelves, "BATCH_SIZE", 1)

    def flaky(posts):
        code = posts[0]["shortcode"]
        if code == "SHELFSKIP0":
            raise RuntimeError("no connection")
        return {} if code == "SHELFSKIP1" else {code: {"shelf": "none", "kind": None, "medium": None}}

    monkeypatch.setattr(shelves, "sort_batch", flaky)
    result = shelves.sort_posts(db, db.get_unsorted_posts())
    assert result["unsorted"] == 2 and result["error"] == "no connection"
    assert {p["shortcode"] for p in db.get_unsorted_posts()} == {"SHELFSKIP0", "SHELFSKIP1"}


def test_dry_run_saves_nothing(db, model):
    make_post(db, "SHELFDRY")
    before = db.count_unsorted_posts()
    assert shelves.sort_posts(db, db.get_unsorted_posts(), dry_run=True)["sorted"] == before
    assert db.count_unsorted_posts() == before


def test_routes_sort_in_the_background_one_at_a_time(client, auth, db, model, monkeypatch):
    make_post(db, "SHELFROUTE")
    model["answers"]["SHELFROUTE"] = {"shelf": "recommendation", "kind": "other", "medium": "book"}
    assert client.get("/creative/shelves").status_code == 401
    assert client.post("/creative/shelves/sort").status_code == 401

    body = client.get("/creative/shelves", headers=auth).json()
    assert body["unsorted"] == db.count_unsorted_posts() > 0
    assert body["shelves"] == [] and body["sorting"] is False and body["error"] is None

    # While another sort holds the lock, a second one does not start.
    with routes.creative._sort_lock:
        assert client.post("/creative/shelves/sort", headers=auth).json()["started"] is False
        assert client.get("/creative/shelves", headers=auth).json()["sorting"] is True

    assert client.post("/creative/shelves/sort", headers=auth).json()["started"] is True
    for _ in range(100):
        body = client.get("/creative/shelves", headers=auth).json()
        if not body["sorting"]:
            break
        time.sleep(0.05)
    assert body["sorting"] is False and body["unsorted"] == 0
    assert body["shelves"] == [
        {"shortcode": "SHELFROUTE", "shelf": "recommendation", "kind": "other", "medium": "book"}
    ]
