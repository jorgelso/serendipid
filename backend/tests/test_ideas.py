"""Project ideas and projects of the Creativity section. No API is ever called."""

import copy
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
import api_common
from core import app_config
from core.creative import claude, ideas, look

from .conftest import make_post
from .test_creative import clean  # noqa: F401  (autouse: empty tables, own config, no keys)
from .test_look import claim, raw

USAGE = {"input_tokens": 5_000, "output_tokens": 2_000}
CALL_USD = (5_000 * 4 + 2_000 * 20) / 1e6


@pytest.fixture(scope="module")
def client():
    return TestClient(api.app, raise_server_exceptions=False, headers={"X-API-Key": api_common.current_api_token()})


@pytest.fixture(autouse=True)
def no_rounds(db, clean):  # noqa: F811
    for table in ("creative_rounds", "creative_projects"):
        db._conn.execute(f"DELETE FROM {table}")
    db._conn.commit()


@pytest.fixture
def now(monkeypatch):
    """Rounds run at once instead of in a thread."""
    class Now:
        def __init__(self, target, args, daemon):
            self.start = lambda: target(*args)
    monkeypatch.setattr(ideas, "threading", SimpleNamespace(Thread=Now))


RECORD = raw([{**claim(), "claim": "Orange light from the left"}])


def analysed(db, *names, role="work", **fields):
    for name in names:
        make_post(db, name, **fields)
        db.save_creative_scope({name: (True, None)}, "text")
        db.save_creative_record({**copy.deepcopy(RECORD), "shortcode": name, "role": role, "prompt_version": 5}, look.MODEL)


def idea(*sources, title="A title", **fields):
    lines = [{"slot": "form", "text": f"from {s}", "source": s} for s in sources]
    return {"title": title, "idea": "What it is.", "lines": lines, "left_out": [], "limit": "One evening.", "first_hour": "Start.",
            "needs": "A camera.", "steps": ["One."], "other_way": "Simpler.", "risk": "Rain.", "help": [], **fields}


def answers(monkeypatch, *replies):
    """Each reply is a list of ideas, or searches as [(looking_for, kind)]. Returns the requests that were sent."""
    sent, left = [], list(replies)

    def send(body, key, resend):
        sent.append(copy.deepcopy(body))
        reply = left.pop(0)
        if isinstance(reply, str):
            return {"stop_reason": reply, "content": [], "usage": USAGE}
        if isinstance(reply[0], tuple):
            content = [{"type": "tool_use", "id": f"t{i}", "name": "search_saved", "input": {"looking_for": q, "kind": k}}
                       for i, (q, k) in enumerate(reply)]
            return {"stop_reason": "tool_use", "content": content, "usage": USAGE}
        return {"stop_reason": "end_turn", "content": [{"type": "text", "text": json.dumps({"ideas": reply})}], "usage": USAGE}
    monkeypatch.setattr(claude, "send", send)
    return sent


def ask(client, *posts, **fields):
    return client.post("/creative/ideas", json={"posts": [{"shortcode": p} for p in posts], **fields})


def first_round(client):
    return client.get("/creative/ideas").json()["rounds"][0]


def test_several_posts_are_combined(client, db, monkeypatch, now):
    analysed(db, "a", "b", "c")
    sent = answers(monkeypatch, [idea("a", "b", "c", "NEW"), idea("a", "b", left_out=[{"post": "c", "why": "It adds nothing."}])])
    got = client.post("/creative/ideas", json={"posts": [{"shortcode": "a", "want": "the light"}, {"shortcode": "b"}, {"shortcode": "c"}],
                                               "brief": "a zine", "limit": "black and white"}).json()
    round_ = client.get(f"/creative/ideas/{got['id']}").json()["round"]
    assert round_["state"] == "done" and [i["left_out"] for i in round_["ideas"]] == [[], [{"post": "c", "why": "It adds nothing."}]]
    prompt = sent[0]["messages"][0]["content"][0]["text"]
    assert "each combining all the chosen posts" in prompt and "a zine" in prompt and "black and white" in prompt
    assert "They want from it: the light" in prompt and prompt.count('"post": ') == 3
    assert db.creative_spent_usd() == pytest.approx(CALL_USD) and db.creative_reserved_usd() == 0


def test_a_post_left_out_in_silence_is_named(client, db, monkeypatch, now):
    analysed(db, "a", "b")
    answers(monkeypatch, [idea("a")])
    ask(client, "a", "b")
    assert first_round(client)["ideas"][0]["left_out"] == [{"post": "b", "why": ""}]


def test_an_idea_with_a_post_nobody_showed_is_dropped(client, db, monkeypatch, now):
    analysed(db, "a", "other")
    answers(monkeypatch, [idea("a", "other"), idea("a", help=[{"post": "other", "teaches": "x"}]), idea("NEW")])
    ask(client, "a")
    kept = first_round(client)["ideas"]
    assert len(kept) == 1 and kept[0]["help"] == []


def test_searching_finds_a_post_to_add_and_help(client, db, monkeypatch, now):
    analysed(db, "a", "b")
    analysed(db, "lesson", role="tutorial")
    sent = answers(monkeypatch, [("orange", "anything"), ("orange", "how_to")],
                   [idea("a", "b", help=[{"post": "lesson", "teaches": "the first step"}])])
    ask(client, "a")
    found = [json.loads(r["content"]) for r in sent[1]["messages"][-1]["content"]]
    assert {p["post"] for p in found[0]} == {"b", "lesson"} and [p["post"] for p in found[1]] == ["lesson"]
    got = first_round(client)["ideas"][0]
    assert got["added"] == ["b"] and got["help"][0]["post"] == "lesson"
    assert db.creative_posts_added_lately() == {"b"}
    # The next round is told what was shown, and is not offered the same post again.
    sent = answers(monkeypatch, [("orange", "anything")], [idea("a")])
    ask(client, "a")
    assert "A title: What it is." in sent[0]["messages"][0]["content"][0]["text"]
    assert {p["post"] for p in json.loads(sent[1]["messages"][-1]["content"][0]["content"])} == {"lesson"}


def test_searching_ends(client, db, monkeypatch, now):
    analysed(db, "a")
    sent = answers(monkeypatch, *[[("x", "anything")]] * 5)
    ask(client, "a")
    assert len(sent) == ideas.SEARCH_TURNS + 2 and first_round(client)["state"] == "failed"
    assert sent[-1]["messages"][-1]["content"][0]["content"].startswith("No searches left")
    marks = sum("cache_control" in block for m in sent[-1]["messages"] for block in m["content"])
    assert marks <= 4


def test_an_answer_that_missed_the_schema_is_asked_for_once_more(client, db, monkeypatch, now):
    analysed(db, "a")
    sent = answers(monkeypatch, "schema_enforcement_failed", [idea("a")])
    ask(client, "a")
    assert sent[0] == sent[1] and first_round(client)["state"] == "done"
    assert db.creative_spent_usd() == pytest.approx(2 * CALL_USD)
    sent = answers(monkeypatch, *["schema_enforcement_failed"] * 3)
    ask(client, "a")
    assert len(sent) == 2 and first_round(client)["state"] == "failed"


def test_what_the_owner_marked_as_wrong_is_not_used(db):
    analysed(db, "a")
    kind, text = "claim", "Orange light from the left"
    assert text in json.dumps(ideas.describe(db, "a"), ensure_ascii=False)
    db.set_statement_wrong("a", kind, text, True)
    assert text not in json.dumps(ideas.describe(db, "a"), ensure_ascii=False)


def test_requests_that_cannot_work(client, db, monkeypatch, now):
    analysed(db, "a")
    make_post(db, "outside")
    make_post(db, "bare")
    db.save_creative_scope({"bare": (True, None)}, "text")
    answers(monkeypatch)
    assert ask(client).status_code == 400
    assert ask(client, "a", "a").status_code == 400
    assert ask(client, "outside").status_code == ask(client, "bare").status_code == 400
    assert ask(client, *"abcdefghi").status_code == 422
    db.log_creative_spend("look", look.MODEL, app_config.creative_monthly_limit_usd())
    assert ask(client, "a").status_code == 409


def test_the_limit_holds_for_every_call(client, db, monkeypatch, now):
    analysed(db, "a")
    app_config.import_config({"creative_monthly_limit_usd": 0.05})
    assert answers(monkeypatch, [idea("a")]) == []
    ask(client, "a")
    failed = first_round(client)
    assert failed["state"] == "failed" and "limit" in failed["error"]


def test_one_idea_can_be_changed(client, db, monkeypatch, now):
    analysed(db, "a", "b")
    answers(monkeypatch, [idea("a"), idea("a", "b", title="Second")])
    first = ask(client, "a", "b", brief="a film").json()["id"]
    sent = answers(monkeypatch, [idea("a", "b", title="Shorter")])
    got = client.post("/creative/ideas", json={"change": {"round": first, "idea": 1, "text": "make it shorter"}})
    assert got.status_code == 200, got.text
    prompt = sent[0]["messages"][0]["content"][0]["text"]
    assert "make it shorter" in prompt and '"title": "Second"' in prompt and "a film" in prompt
    changed = first_round(client)
    assert changed["request"]["change"] == {"round": first, "text": "make it shorter", "title": "Second"}
    assert client.post("/creative/ideas", json={"change": {"round": first, "idea": 7, "text": "x"}}).status_code == 404


def test_a_changed_idea_remembers_who_chose_its_posts(client, db, monkeypatch, now):
    analysed(db, "a", "b")
    monkeypatch.setattr(ideas, "_search", lambda *args: [{"post": "a", "type": "work", "in_one_line": "", "says": []}])
    answers(monkeypatch, [("paper", "work")], [idea("a")])
    ask(client, brief="something with paper")
    answers(monkeypatch, [idea("a", title="Shorter")])
    wish = first_round(client)
    assert client.post("/creative/ideas", json={"change": {"round": wish["id"], "idea": 0, "text": "shorter"}}).status_code == 200
    changed = first_round(client)
    assert changed["id"] != wish["id"] and changed["ideas"][0]["added"] == ["a"], "the app had chosen it, not they"
    client.post("/creative/projects", json={"round": changed["id"], "idea": 0})
    assert db.get_creative_liked() == {}


def test_projects(client, db, monkeypatch, now):
    analysed(db, "a", "b")
    answers(monkeypatch, [idea("a", "b", title="Keep me")])
    round_id = ask(client, "a", "b").json()["id"]
    keep = {"round": round_id, "idea": 0}
    project = client.post("/creative/projects", json=keep).json()["id"]
    assert client.post("/creative/projects", json=keep).json()["id"] == project
    assert client.post("/creative/projects", json={"round": round_id, "idea": 3}).status_code == 404
    assert first_round(client)["ideas"][0]["project_id"] == project

    path = f"/creative/projects/{project}"
    assert client.patch(path, json={"status": "doing", "notes": "Saturday", "board_id": "b1"}).status_code == 200
    assert client.patch(path, json={}).status_code == 400 and client.patch(path, json={"status": "maybe"}).status_code == 422
    client.patch(path, json={"board_id": None})
    got = client.get(path).json()["project"]
    assert (got["title"], got["status"], got["notes"], got["board_id"], got["source"]) == ("Keep me", "doing", "Saturday", None, "app")

    # Hiding a post keeps the idea and only stops naming the post.
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'b'")
    db._conn.commit()
    assert [line["source"] for line in client.get(path).json()["project"]["idea"]["lines"]] == ["a", "HIDDEN"]
    assert [p["shortcode"] for p in first_round(client)["request"]["posts"]] == ["a"]

    backup = client.get("/export").json()["creative"]
    db._conn.execute("DELETE FROM creative_projects")
    db._conn.commit()
    for _ in range(2):
        assert client.post("/import", json={"creative": backup}).status_code == 200
    restored = client.get("/creative/projects").json()["projects"]
    assert [(p["title"], p["notes"]) for p in restored] == [("Keep me", "Saturday")]
    assert client.delete(f"/creative/projects/{restored[0]['id']}").status_code == 200
    assert client.get(path).status_code == 404


def test_a_restart_ends_what_was_running(client, db):
    analysed(db, "a")
    round_id = db.start_creative_round({"posts": [{"shortcode": "a", "want": ""}], "brief": "", "limit": ""}, "m", 1)
    db.reserve_creative("creative_rounds", round_id, 1.0, 10.0)
    assert db.creative_reserved_usd() == 1.0
    db.end_interrupted_creative_rounds()
    assert first_round(client)["state"] == "failed" and db.creative_reserved_usd() == 0
    assert db.creative_spent_usd() == 1.0, "it may have arrived, so the most it can cost counts"


def test_about_you(client):
    assert client.post("/creative/about", json={"text": " I film on a phone. "}).status_code == 200
    assert client.get("/creative/ideas").json()["about"] == "I film on a phone."
    assert client.post("/creative/about", json={"text": "x" * 2001}).status_code == 400
