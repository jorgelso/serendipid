"""The Creativity section's Library: scope, jobs, costs, search and measuring. No API is ever called."""

import io
import json
import time

import numpy as np
import pytest
import requests
from fastapi.testclient import TestClient
from PIL import Image

import api
import api_common
from core import app_config
from core.creative import claude, jobs, look, measure, scope, search
from core.model_router import ModelRouter

from .conftest import make_post
from .test_look import claim, feel, raw, reading

TABLES = ("creative_posts", "creative_measures", "creative_records", "creative_statements", "creative_feedback",
          "creative_references", "creative_jobs", "creative_spend", "post_shelves", "analyses")
USAGE = {"input_tokens": 10_000, "output_tokens": 5_000}
LOOK_USD = (10_000 * 2 + 5_000 * 10) / 1e6 / 2


@pytest.fixture(scope="module")
def client():
    return TestClient(api.app, raise_server_exceptions=False)


@pytest.fixture(scope="module")
def auth():
    return {"X-API-Key": api_common.current_api_token()}


@pytest.fixture(autouse=True)
def clean(db, monkeypatch, tmp_path):
    for table in TABLES:
        db._conn.execute(f"DELETE FROM {table}")
    db._conn.commit()
    monkeypatch.setenv(app_config.CONFIG_PATH_ENV, str(tmp_path / "user_config.json"))
    app_config.reload()
    monkeypatch.setattr(ModelRouter, "_key", lambda self, name: "key" if name == "ANTHROPIC_API_KEY" else None)
    yield
    monkeypatch.undo()
    app_config.reload()


def jpeg():
    out = io.BytesIO()
    Image.new("RGB", (720, 640)).save(out, "JPEG")
    return out.getvalue()


def creative(db, *names, **fields):
    for name in names:
        make_post(db, name, **fields)
    db.save_creative_scope({name: (True, None) for name in names}, "text")


def store(db, shortcode, claims, **fields):
    """A post of the Library with a record of these claims."""
    creative(db, shortcode)
    record = {**raw([claim(text) for text in claims]), "shortcode": shortcode, "prompt_version": 4, **fields}
    db.save_creative_record(record, "m", 0.03)


class FakeClaude:
    """Batches that end at once. `answers` maps a shortcode to the results it gets, one per try."""

    def __init__(self):
        self.batches, self.answers, self.create_error = {}, {}, None

    def create_batch(self, requests, key, known=()):
        if self.create_error:
            error, self.create_error = self.create_error, None
            raise error
        batch = f"batch{len(self.batches) + 1}"
        self.batches[batch] = list(requests)
        return batch

    def batch_results(self, batch, key):
        return {sc: self.result(sc) for sc in self.batches[batch]}

    def result(self, shortcode):
        planned = self.answers.get(shortcode)
        if planned:
            return planned.pop(0)
        answer = raw([claim(f"{shortcode} lamp {i}") for i in range(4)])
        return {"type": "succeeded", "message": {"stop_reason": "end_turn", "usage": USAGE,
                                                 "content": [{"type": "text", "text": json.dumps(answer)}]}}


@pytest.fixture
def api_calls(monkeypatch):
    fake = FakeClaude()
    monkeypatch.setattr(claude, "create_batch", fake.create_batch)
    monkeypatch.setattr(claude, "batch_results", fake.batch_results)
    monkeypatch.setattr(claude, "find_batch", lambda *a: None)
    monkeypatch.setattr(measure, "measure_post", lambda sc: ({"kind": "video", "duration_s": 10.0}, [("Sheet 1", jpeg())]))
    monkeypatch.setattr(jobs, "POLL_S", 0)
    monkeypatch.setattr(jobs, "OFFLINE_S", 0)
    return fake


def run(db):
    runner = jobs.Runner()
    runner.start(db)
    until = time.time() + 10
    while runner.running:
        assert time.time() < until, "the runner did not finish"
        time.sleep(.01)
    return runner


# ── Jobs ───────────────────────────────────────────────────────────────────

def test_queued_posts_get_a_record_and_a_cost(db, api_calls):
    creative(db, "A", "B")
    make_post(db, "outside")
    assert db.queue_creative() == 2
    assert run(db).problem is None
    assert db.get_creative_jobs("waiting", "sending", "sent", "failed") == []
    post = db.get_creative_post("A")
    assert [c["claim"] for c in post["record"]["claims"]] == [f"A lamp {i}" for i in range(4)]
    assert post["measured"]["duration_s"] == 10.0
    assert db.creative_spent_usd() == pytest.approx(2 * LOOK_USD)
    assert db.creative_reserved_usd() == 0
    assert db.queue_creative() == 0, "posts with a record are not queued again"
    assert db.queue_creative(["A"], again=True) == 1


def test_a_failing_post_is_tried_three_times_and_then_shows_why(db, api_calls):
    creative(db, "bad", "good")
    refused = {"type": "succeeded", "message": {"stop_reason": "refusal", "usage": USAGE, "content": []}}
    api_calls.answers["bad"] = [refused, {"type": "expired"}, refused]
    db.queue_creative()
    run(db)
    assert db.get_creative_post("good")["record"]
    (job,) = db.get_creative_jobs("failed")
    assert job["shortcode"] == "bad" and job["tries"] == 3 and "refusal" in job["error"]
    # Refused answers are billed as well.
    assert db.creative_spent_usd() == pytest.approx(3 * LOOK_USD)
    db.queue_creative(["bad"])
    run(db)
    assert db.get_creative_post("bad")["record"]


def test_media_that_cannot_be_measured_fails_without_a_call(db, api_calls, monkeypatch):
    creative(db, "gone")

    def missing(shortcode):
        raise measure.MeasureError("no video or picture is stored for this post")
    monkeypatch.setattr(measure, "measure_post", missing)
    db.queue_creative()
    run(db)
    assert db.get_creative_jobs("failed")[0]["error"].startswith("no video")
    assert not api_calls.batches


def test_the_monthly_limit_is_never_passed(db, api_calls):
    names = [f"P{i}" for i in range(6)]
    creative(db, *names)
    db.queue_creative()
    request = look.build_request(look.build_packet(db.get_look_input("P0"), {"duration_s": 10.0}), [("Sheet 1", jpeg())])
    most = claude.worst_case_usd(request, [("Sheet 1", jpeg())], batch=True)
    assert most > LOOK_USD
    limit = most * 1.5
    app_config.import_config({"creative_monthly_limit_usd": limit})
    runner = run(db)
    assert runner.problem == jobs.LIMIT
    assert all(len(names) == 1 for names in api_calls.batches.values()), "only one post's worst case fits at a time"
    assert 0 < db.creative_spent_usd() <= limit
    assert len(db.get_creative_jobs("waiting")) == 6 - len(api_calls.batches)
    app_config.import_config({"creative_monthly_limit_usd": 10})
    assert run(db).problem is None
    assert not db.get_creative_jobs("waiting")


def test_a_limit_of_zero_sends_nothing(db, api_calls):
    creative(db, "A")
    app_config.import_config({"creative_monthly_limit_usd": 0})
    db.queue_creative()
    assert run(db).problem == jobs.LIMIT
    assert not api_calls.batches


def test_a_batch_sent_before_a_crash_is_found_and_not_sent_again(db, api_calls, monkeypatch):
    creative(db, "A", "B")
    db.queue_creative()
    db.mark_creative_sending({"A": .1, "B": .1})
    for name in "AB":
        db.save_creative_measures(name, 7, {"kind": "video", "duration_s": 10.0})
    api_calls.batches["lost"] = ["A", "B"]
    monkeypatch.setattr(claude, "find_batch", lambda since, size, key, known: "lost" if size == 2 else None)
    run(db)
    assert list(api_calls.batches) == ["lost"]
    assert db.get_creative_post("A")["record"] and db.get_creative_post("B")["record"]


def test_a_dropped_connection_is_waited_out(db, api_calls):
    creative(db, "A")
    db.queue_creative()
    api_calls.create_error = claude.ConnectionLost("offline")
    assert run(db).problem is None
    assert db.get_creative_post("A")["record"]


def test_a_refused_request_stops_the_run_and_keeps_the_queue(db, api_calls):
    creative(db, "A")
    db.queue_creative()
    api_calls.create_error = claude.ClaudeError("The Claude API answered 401: invalid x-api-key")
    assert "401" in run(db).problem
    (job,) = db.get_creative_jobs("waiting")
    assert job["tries"] == 0 and job["reserved_usd"] == 0


def test_a_cancelled_job_is_not_sent(db):
    creative(db, "A", "B")
    db.queue_creative()
    db.drop_creative_job("A")
    assert db.mark_creative_sending({"A": .1, "B": .1}) == ["B"]
    assert db.cancel_waiting_creative() == 0
    assert [j["shortcode"] for j in db.get_creative_jobs("sending")] == ["B"]


# ── Sending ────────────────────────────────────────────────────────────────

def test_a_batch_that_arrived_despite_a_dropped_connection_is_not_sent_twice(monkeypatch):
    sent = []

    class Answer:
        def __init__(self, body):
            self.json = lambda: body

    def call(method, url, key, **kwargs):
        if method == "POST":
            sent.append(kwargs["json"])
            raise claude.ConnectionLost("dropped")
        counts = {"processing": 1}
        return Answer({"data": [
            {"id": "older", "created_at": "2099-01-01T00:00:00Z", "request_counts": counts},
            {"id": "other size", "created_at": "2099-01-01T00:00:00Z", "request_counts": {"processing": 2}},
            {"id": "too old", "created_at": "2001-01-01T00:00:00Z", "request_counts": counts},
            {"id": "mine", "created_at": "2099-01-01T00:00:00Z", "request_counts": counts}]})
    monkeypatch.setattr(claude, "_call", call)
    monkeypatch.setattr(claude.time, "sleep", lambda s: None)
    assert claude.create_batch({"A": {}}, "key", {"older"}) == "mine"
    assert len(sent) == 1


def test_the_worst_case_covers_a_full_answer():
    request = look.build_request({"measured": {}}, [("Sheet 1", jpeg())])
    full = claude.cost_usd(look.MODEL, {"output_tokens": look.MAX_TOKENS}, batch=True)
    assert full < claude.worst_case_usd(request, [("Sheet 1", jpeg())], batch=True) < 2 * full


# ── Scope ──────────────────────────────────────────────────────────────────

SPEECH = "word " * 40


def shelve(db, **shelves):
    for name, shelf in shelves.items():
        make_post(db, name, audio_transcription="" if name == "quiet" else SPEECH)
        db.save_shelves({name: {"shelf": shelf, "kind": None, "medium": None}}, "m")


def test_unclear_posts_are_decided_by_their_frames(db, monkeypatch):
    shelve(db, yes="none", no="none", maybe="none", quiet="none", styled="style")
    said = {"yes": "yes", "no": "no", "maybe": "maybe", "quiet": "no"}
    asked, looked_at = [], []

    def text_model(self, model, prompt, usage=None, **kwargs):
        ids = [p["id"] for p in json.loads(prompt.split("POSTS:\n")[1])]
        asked.extend(ids)
        usage.update(prompt_tokens=1000, completion_tokens=100)
        return json.dumps({"posts": [{"id": i, "scope": said[i], "why": "because"} for i in ids]})

    def frames_model(request, key):
        looked_at.append(request["messages"][0]["content"][-1]["text"].split("Title: ")[1])
        yes = "quiet" in looked_at[-1]
        return {"stop_reason": "end_turn", "usage": USAGE,
                "content": [{"type": "text", "text": json.dumps({"scope": "yes" if yes else "no", "why": "x"})}]}
    monkeypatch.setattr(ModelRouter, "_openai_text", text_model)
    monkeypatch.setattr(claude, "send", frames_model)
    monkeypatch.setattr(measure, "measure_post", lambda sc: ({}, [("Sheet 1", jpeg())]))

    assert db.count_undecided_creative() == 4
    assert scope.sort_creative(db) == {"left": 0, "error": None}
    assert sorted(asked) == ["maybe", "no", "quiet", "yes"]
    assert sorted(looked_at) == ["Title maybe", "Title quiet"]
    assert [p["shortcode"] for p in db.get_creative_library()] == ["quiet", "yes"]
    assert {r["what"] for r in db.get_creative_spend()} == {"sort", "frames"}
    assert scope.sort_creative(db) == {"left": 0, "error": None} and len(asked) == 4


def test_sorting_stops_at_the_limit(db, monkeypatch):
    shelve(db, A="none")
    app_config.import_config({"creative_monthly_limit_usd": 0})
    result = scope.sort_creative(db)
    assert result["left"] == 1 and "limit" in result["error"]


def test_a_sort_error_says_what_the_api_said(db, monkeypatch):
    shelve(db, A="none")
    response = requests.Response()
    response.status_code, response._content = 429, b'{"error": {"message": "Your credit balance is exhausted."}}'

    def refuse(self, *args, **kwargs):
        response.raise_for_status()
    monkeypatch.setattr(ModelRouter, "_openai_text", refuse)
    assert scope.sort_creative(db) == {"left": 1, "error": "Your credit balance is exhausted."}


def test_the_owners_decision_is_final(db):
    creative(db, "A")
    db.save_creative_scope({"A": (False, None)}, "owner")
    db.save_creative_scope({"A": (True, "looks creative")}, "frames")
    assert db.get_creative_library() == []


def test_hidden_posts_are_never_sent(db):
    creative(db, "A")
    db.queue_creative()
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'A'")
    db._conn.commit()
    assert db.get_look_input("A") is None
    assert db.get_creative_post("A") is None
    assert db.get_creative_library() == []


# ── Search ─────────────────────────────────────────────────────────────────

def found(db, query, embed=lambda text: None):
    return [r["shortcode"] for r in search.search(db, query, embed)]


def test_search_finds_words_phrases_and_leaves_out_exclusions(db):
    store(db, "neon", ["Neon signs reflect in wet asphalt", "The phone is held low"])
    store(db, "beach", ["Golden hour light falls on wet sand", "Slow waves"])
    assert set(found(db, "wet reflections")) == {"neon", "beach"}
    assert found(db, "wet reflections")[0] == "neon", "word forms match and more words rank higher"
    assert found(db, "wet -phone") == ["beach"]
    assert found(db, '"golden hour" wet') == ["beach"]
    assert found(db, '"hour golden"') == []
    assert found(db, "-phone") == []
    assert found(db, "the sand") == ["beach"], "filler words do not count"
    assert found(db, 'a" OR (b* NEAR') is not None, "query syntax in the text is harmless"


def test_moods_and_styles_reach_the_library_and_search_until_marked_as_wrong(db):
    store(db, "new", ["Light"] * 4, look_and_feel=feel(moods=[reading("nostalgic", t=[1.0])], styles=[reading("camcorder", t=[1.0])]))
    store(db, "old", ["Light"] * 4)
    db._conn.execute("UPDATE creative_records SET record = json_remove(record, '$.look_and_feel') WHERE shortcode = 'old'")
    looks = lambda: {p["shortcode"]: p["looks"] for p in db.get_creative_library()}
    assert looks() == {"new": {"moods": ["nostalgic"], "styles": ["camcorder"], "themes": []},
                       "old": {"moods": [], "styles": [], "themes": []}}
    assert found(db, "nostalgic") == ["new"]
    assert db.set_statement_wrong("new", "mood", "nostalgic: one orange lamp in a dark room", True)
    assert looks()["new"] == {"moods": [], "styles": ["camcorder"], "themes": []}
    assert found(db, "nostalgic") == []


def test_search_by_meaning_and_its_matches(db):
    store(db, "neon", ["Neon signs reflect in wet asphalt"])
    store(db, "beach", ["Slow waves"])
    axis = {"neon": 0, "beach": 1}
    rows = db._conn.execute("SELECT id, shortcode, kind FROM creative_statements").fetchall()
    vectors = []
    for id_, shortcode, kind in rows:
        vector = np.zeros(search.SIZE, np.float32)
        vector[axis[shortcode] if kind == "claim" else 9] = 1
        vectors.append((id_, vector.tobytes()))
    db.save_statement_embeddings(vectors)
    query = np.zeros(1536)
    query[0] = 3
    (result,) = search.search(db, "city at night", lambda text: query.tolist())
    assert result["shortcode"] == "neon"
    assert result["matches"] == [{"kind": "claim", "text": "Neon signs reflect in wet asphalt", "basis": "seen",
                                  "place": {"t": [2.0], "slide": [], "quote": "", "measure": ""}}]


def test_a_new_record_replaces_the_old_statements_in_search(db):
    store(db, "A", ["Purple smoke"])
    store(db, "A", ["Green smoke"])
    assert found(db, "purple") == [] and found(db, "green") == ["A"]


# ── Routes ─────────────────────────────────────────────────────────────────

def test_library_and_post_routes(client, auth, db):
    store(db, "A", ["Neon signs"], disciplines=["photography"])
    creative(db, "B")
    body = client.get("/creative/library", headers=auth).json()
    assert body["posts"][0]["techniques"] == []
    assert [(p["shortcode"], p["role"], p["disciplines"]) for p in body["posts"]] == [
        ("A", "work", ["photography"]), ("B", None, [])]
    assert body["status"]["total"] == 2 and body["status"]["analysed"] == 1
    assert body["status"]["look_usd"] == look.TYPICAL_USD
    assert client.get("/creative/status", headers=auth).json()["status"] == body["status"]
    post = client.get("/creative/posts/A", headers=auth).json()["post"]
    assert post["in_scope"] is True and post["record"]["claims"][0]["claim"] == "Neon signs" and post["wrong"] == []
    assert client.get("/creative/posts/nope", headers=auth).status_code == 404
    assert client.get("/creative/library").status_code == 401


def test_marking_a_statement_as_wrong_takes_it_out_of_search(client, auth, db):
    store(db, "A", ["Neon signs"])
    url, body = "/creative/posts/A/wrong", {"kind": "claim", "text": "Neon signs"}
    results = lambda: client.get("/creative/search", params={"q": "neon"}, headers=auth).json()["results"]
    assert results()
    assert client.post(url, json=body, headers=auth).status_code == 200
    assert not results()
    assert client.get("/creative/posts/A", headers=auth).json()["post"]["wrong"] == [body]
    client.post(url, json={**body, "wrong": False}, headers=auth)
    assert results()
    assert client.post(url, json={**body, "text": "never said"}, headers=auth).status_code == 404


def test_removing_a_post_from_the_library(client, auth, db):
    creative(db, "A")
    db.queue_creative()
    assert client.post("/creative/posts/A/scope", json={"in_scope": False}, headers=auth).status_code == 200
    assert db.get_creative_library() == [] and db.get_creative_jobs("waiting") == []
    client.post("/creative/posts/A/scope", json={"in_scope": True}, headers=auth)
    assert len(db.get_creative_library()) == 1


def test_marking_references(client, auth, db):
    creative(db, "A", "B")
    make_post(db, "C")
    make_post(db, "hidden")
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'hidden'")
    mark = lambda name, on: client.post(f"/creative/posts/{name}/reference", json={"reference": on}, headers=auth)
    marked = lambda: [p["shortcode"] for p in client.get("/creative/library", headers=auth).json()["posts"] if p["reference"]]
    assert marked() == [] and client.get("/creative/posts/A", headers=auth).json()["post"]["reference"] is False
    assert mark("A", True).status_code == mark("A", True).status_code == 200
    # A post outside the Library joins it, and is not queued for a paid analysis.
    assert mark("C", True).status_code == 200
    assert marked() == ["A", "C"] and db.get_creative_jobs("waiting") == []
    assert client.get("/creative/posts/C", headers=auth).json()["post"]["reference"] is True
    # Neither a new record nor a later sort changes the mark.
    store(db, "A", ["Neon signs"])
    db.save_creative_scope({"C": (False, "no")}, "text")
    assert marked() == ["A", "C"]
    # Taking the mark back leaves the post in the Library.
    mark("A", False)
    assert marked() == ["C"] and len(db.get_creative_library()) == 3
    assert mark("hidden", True).status_code == mark("nope", True).status_code == 404


def test_changing_the_limit(client, auth, db):
    assert client.post("/creative/limit", json={"usd": 25}, headers=auth).json()["limit_usd"] == 25
    assert client.get("/creative/spend", headers=auth).json()["limit_usd"] == 25
    assert client.post("/creative/limit", json={"usd": -1}, headers=auth).status_code == 400


def test_analysing_again_needs_names(client, auth):
    assert client.post("/creative/analyse", json={"again": True}, headers=auth).status_code == 400


def test_the_owners_choices_survive_a_backup(client, auth, db):
    store(db, "A", ["Neon signs"])
    make_post(db, "B")
    db.save_creative_scope({"B": (False, None)}, "owner")
    db.set_statement_wrong("A", "claim", "Neon signs", True)
    db.set_creative_reference("A", True)
    export = client.get("/export", headers=auth).json()
    for table in TABLES:
        db._conn.execute(f"DELETE FROM {table}")
    db._conn.commit()
    assert client.post("/import", json=export, headers=auth).status_code == 200
    assert client.get("/export", headers=auth).json()["creative"] == export["creative"] == {
        "scope": [{"shortcode": "B", "in_scope": 0}],
        "wrong": [{"shortcode": "A", "kind": "claim", "text": "Neon signs"}],
        "references": ["A"],
        "projects": [], "claims": [], "finds": []}


# ── Measuring ──────────────────────────────────────────────────────────────

def test_measuring_a_video_finds_its_cut(tmp_path):
    import cv2

    noise = np.random.default_rng(1)
    shots = [cv2.resize(noise.integers(0, 255, (*grid, 3), np.uint8), (180, 320), interpolation=cv2.INTER_NEAREST)
             for grid in ((16, 9), (11, 7))]
    clip = cv2.VideoWriter(str(tmp_path / "video.mp4"), cv2.VideoWriter_fourcc(*"mp4v"), 30, (180, 320))
    for i in range(90):
        clip.write(shots[i >= 45])
    clip.release()
    measured = measure._measure_video(tmp_path / "video.mp4", tmp_path)
    assert measured["duration_s"] == 3.0 and measured["shots"]["count"] == 2
    assert measured["shots"]["starts_s"] == [0.0, 1.5]
    assert measured["camera"]["seconds_by_label"] == {"steady": 3.0}
    assert (tmp_path / "frames_1.jpg").exists() and (tmp_path / "strip.jpg").exists()


def test_measuring_pictures(tmp_path):
    for i in range(5):
        Image.new("RGB", (400, 500), (200, 30, 30)).save(tmp_path / f"{i + 1}.jpg")
    (tmp_path / "out").mkdir()
    videos, images = measure.media_files(tmp_path)
    assert not videos and len(images) == 5
    measured = measure._measure_images(images, tmp_path / "out")
    assert measured["count"] == 5 and measured["look_all"]["palette"][0]["share"] > .1
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == ["frames_1.jpg", "frames_2.jpg"]


def test_thumbnails_are_not_slides(tmp_path):
    for name in ("10.jpg", "2.jpg", "thumbnail.jpg"):
        (tmp_path / name).touch()
    assert [p.name for p in measure.media_files(tmp_path)[1]] == ["2.jpg", "10.jpg"]


def test_a_post_without_media_says_so():
    with pytest.raises(measure.MeasureError, match="no video or picture"):
        measure.measure_post("no-such-post")


def _run_of_jumps(pictures, hold=5):
    """Each picture held for five frames, 0.17 s, between two still shots."""
    return [pictures[0]] * 20 + [p for p in pictures[1:-1] for _ in range(hold)] + [pictures[-1]] * 20


def test_a_fast_camera_move_is_not_a_run_of_cuts():
    import cv2
    from core.creative.cuts import find_cuts

    random = np.random.default_rng(3)
    wall = cv2.resize(random.integers(0, 255, (30, 40, 3), np.uint8), (400, 300), interpolation=cv2.INTER_CUBIC)
    move = [wall[20:240, 12 * k:12 * k + 128] for k in range(8)]
    assert find_cuts(_run_of_jumps(move))[0] == []

    others = [cv2.resize(random.integers(0, 255, (22, 13, 3), np.uint8), (128, 220), interpolation=cv2.INTER_CUBIC)
              for _ in range(8)]
    assert len(find_cuts(_run_of_jumps(others))[0]) == 7  # a quick montage stays
