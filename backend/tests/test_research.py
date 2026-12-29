"""Web research on a post or a project. No API is ever called: the answers are made up here."""

import copy
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
import requests
from PIL import Image

from core.creative import claude, measure, research
from core.model_router import ModelRouter

from .test_creative import clean  # noqa: F401  (autouse: empty tables, own config, no keys)
from .test_ideas import analysed, client, idea  # noqa: F401

URL = "https://www.example.com/night-photos/"
PAGE = "Night photos. Set the shutter to 1/15 of a second, and let the flash freeze the person. We sell prints."
QUOTE = "Set the shutter to 1/15 of a second"
USAGE = {"input_tokens": 1_000, "output_tokens": 1_000, "server_tool_use": {"web_search_requests": 2}}
FIRST_USD, CHECK_USD = (1_000 * 2 + 1_000 * 10) / 1e6 + 0.02, (1_000 * 4 + 1_000 * 20) / 1e6 + 0.02


@pytest.fixture(autouse=True)
def nothing_researched(db, clean, monkeypatch):  # noqa: F811
    for table in ("creative_research", "creative_sources", "creative_projects", "creative_rounds"):
        db._conn.execute(f"DELETE FROM {table}")
    db._conn.commit()
    monkeypatch.setattr(ModelRouter, "_key", lambda self, name: "a key")

    class Now:
        def __init__(self, target, args, daemon):
            self.start = lambda: target(*args)
    monkeypatch.setattr(research, "threading", SimpleNamespace(Thread=Now))
    picture = io.BytesIO()
    Image.new("RGB", (56, 56)).save(picture, "JPEG")
    monkeypatch.setattr(measure, "measure_post", lambda shortcode: ({}, [("Sheet 1", picture.getvalue())]))


def step(do="Use a slow shutter.", status="documented", url=URL, quote=QUOTE, settings="1/15 s"):
    return {"do": do, "settings": settings, "gives": "The blur", "tip": "", "status": status, "url": url, "quote": quote}


def answer(*steps, **fields):
    return {"short_answer": "Slow shutter and flash.", "looked_for_maker": "Their site.", "maker_says": [], "steps": list(steps),
            "needs": [], "other_ways": [], "small_version": "Ten photos.", "hard_parts": [], "not_settled": [], **fields}


def fetched(url=URL, text=PAGE, kind="text"):
    return {"type": "web_fetch_tool_result", "tool_use_id": "s1", "content": {
        "type": "web_fetch_result", "url": url, "content": {"type": "document", "title": "Night photos",
                                                            "source": {"type": kind, "media_type": "text/plain", "data": text}}}}


def replies(monkeypatch, *given):
    """Each is (stop reason, content blocks..., the JSON answer). Returns the requests that were sent."""
    sent, left = [], list(given)

    def send(body, key, resend):
        assert resend is False, "a request that may have arrived is never paid for twice"
        sent.append(copy.deepcopy(body))
        reply = left.pop(0)
        if isinstance(reply, Exception):
            raise reply
        stop, *content = reply
        return {"stop_reason": stop, "usage": USAGE,
                "content": [b if isinstance(b, dict) and "type" in b else {"type": "text", "text": json.dumps(b)} for b in content]}
    monkeypatch.setattr(claude, "send", send)
    return sent


def verdicts(**given):
    """steps_0="supported", or a tuple (verdict, about this work, corrected, its settings, what was left over)"""
    out = []
    for name, v in given.items():
        verdict, about, corrected, settings, left = (*v, "", "")[:5] if isinstance(v, tuple) else (v, False, "", "", "")
        out.append({"id": "-".join(name.rsplit("_", 1)), "verdict": verdict, "about_this_work": about, "corrected": corrected,
                    "corrected_settings": settings, "left_over": left, "why": ""})
    return {"verdicts": out, "short_answer": "Checked summary."}


def ask(client, **body):  # noqa: F811
    return client.post("/creative/research", json=body or {"shortcode": "a"})


def newest(client, **params):  # noqa: F811
    return client.get("/creative/research", params=params or {"shortcode": "a"}).json()["research"][0]


def test_a_checked_step_keeps_its_source(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch, ("end_turn", fetched(), answer(step(), step("Hold still.", "proposed", "", ""))),
                   ("end_turn", verdicts(steps_0="supported")))
    assert ask(client).status_code == 200
    got = newest(client)
    assert got["state"] == "done" and [s["status"] for s in got["answer"]["steps"]] == ["documented", "proposed"]
    assert got["answer"]["sources"] == [{"url": URL, "title": "Night photos"}]
    assert got["answer"]["short_answer"] == "Checked summary.", "the summary is checked too"
    first, second = sent
    assert first["model"] == research.MODEL and second["model"] == research.CHECK_MODEL != research.MODEL
    assert [t["max_uses"] for t in first["tools"]] == [research.SEARCHES, research.PAGES] and "tools" not in second
    assert first["messages"][0]["content"][1]["type"] == "image", "it looks at the frames"
    assert PAGE in second["messages"][0]["content"][0]["text"], "the checker reads the page itself"
    assert got["usd"] == pytest.approx(FIRST_USD + CHECK_USD) == pytest.approx(db.creative_spent_usd())
    assert db.creative_reserved_usd() == 0
    assert db._conn.execute("SELECT text FROM creative_sources").fetchone()[0] == PAGE


@pytest.mark.parametrize("bad", [
    step(quote="Set the shutter to 1/30 of a second"),          # not on the page
    step(url="https://example.com/never-opened"),               # a page it did not open
    step(quote="shutter"),                                      # proves nothing
    step(url="https://[maker-site]/night"),                     # not an address at all
    step(quote="freeze the person ... Set the shutter to 1/15"),  # not in this order
])
def test_a_source_that_does_not_hold_is_removed(client, db, monkeypatch, bad):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch, ("end_turn", fetched(), answer(bad, maker_says=[{"what": "x", "url": bad["url"], "quote": bad["quote"]}])))
    ask(client)
    got = newest(client)["answer"]
    assert [(s["status"], s["url"], s["quote"]) for s in got["steps"]] == [("proposed", "", "")] and got["maker_says"] == []
    assert len(sent) == 1, "with no source left there is nothing to check or pay for"


def test_the_second_model_decides_what_a_page_supports(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    other = {"way": "Flash gel", "when_better": "Cheap.", "price": "free", "url": URL, "quote": QUOTE}
    replies(monkeypatch, ("end_turn", fetched(), answer(
        step("A", "maker"), step("B", "maker"), step("C"), step("D"), step("E"), other_ways=[other],
        maker_says=[{"what": "This work", "url": URL, "quote": QUOTE}, {"what": "In general", "url": URL, "quote": QUOTE}])),
        ("end_turn", verdicts(steps_0=("supported", True, ""), steps_1="supported", steps_2=("goes_further", False, "Only this.", "", "Try 1/15 s."),
                              steps_3="not_there", other_ways_0="not_there",
                              maker_says_0=("supported", True, ""), maker_says_1="supported")))
    ask(client)
    got = newest(client)["answer"]
    assert [(s["do"], s["status"], bool(s["url"])) for s in got["steps"]] == [
        ("A", "maker", True), ("B", "documented", True),  # a general remark by the maker confirms nothing about this work
        ("Only this.", "documented", True), ("D", "proposed", False), ("E", "proposed", False)]  # E was not judged
    assert got["steps"][2]["settings"] == "", "settings the page does not give are not kept next to its link"
    assert got["steps"][2]["tip"] == "Try 1/15 s.", "but as a suggestion"
    assert (got["other_ways"][0]["url"], got["other_ways"][0]["price"]) == ("", "unknown")
    assert [m["what"] for m in got["maker_says"]] == ["This work"]


def test_a_corrected_price_is_not_part_of_the_text():
    other = {"way": "Use darktable instead of Lightroom", "when_better": "", "price": "free", "url": URL, "quote": QUOTE}
    done = research.apply_verdicts(answer(other_ways=[other] * 2), verdicts(
        other_ways_0=("goes_further", False, "Use darktable. (price: unknown)"), other_ways_1=("goes_further", False, "It has a paid version (price: paid)."))["verdicts"])
    assert [(o["way"], o["price"]) for o in done["other_ways"]] == [("Use darktable.", "unknown"), ("It has a paid version", "paid")]


def test_a_corrected_step_keeps_its_parts_apart():
    before = {**step("At the jump, lay a burn over the cut.", "documented"), "settings": "Blend: Screen, 0.5 s", "tip": "Try red."}
    done = research.apply_verdicts(answer(before), verdicts(
        steps_0=("goes_further", False, "Lay a burn over a cut.", "Blend: Screen", "Keep it to 0.5 s."))["verdicts"])["steps"][0]
    assert (done["do"], done["settings"], done["tip"]) == ("Lay a burn over a cut.", "Blend: Screen", "Keep it to 0.5 s. Try red.")


def test_the_second_model_gets_the_settings_apart_from_the_step():
    asked = research.check_request(answer({**step("Lay a burn over the cut.", "documented"), "settings": "Blend: Screen"}),
                                   [{"url": URL, "title": "", "text": QUOTE}], {"shortcode": None}, "")["messages"][0]["content"][0]["text"]
    assert '"statement": "Lay a burn over the cut.", "settings": "Blend: Screen"' in asked


def test_the_posts_own_words_are_a_source(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a", caption="All shots were filmed handheld in one evening.")
    sent = replies(monkeypatch, ("end_turn", answer(step("Film handheld.", "maker", research.POST, "filmed handheld in one evening", ""))),
                   ("end_turn", verdicts(steps_0=("supported", True, ""))))
    ask(client)
    got = newest(client)["answer"]
    assert got["steps"][0]["status"] == "maker" and got["sources"] == []
    assert "All shots were filmed handheld" in sent[1]["messages"][0]["content"][0]["text"]


def test_a_paused_answer_goes_on(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch, ("pause_turn", fetched()), ("end_turn", answer(step())), ("end_turn", verdicts(steps_0="supported")))
    ask(client)
    assert newest(client)["answer"]["steps"][0]["url"] == URL, "a page read before the pause counts"
    assert sent[1]["messages"][-1] == {"role": "assistant", "content": [fetched()]}
    assert sent[1]["messages"][0] == sent[0]["messages"][0] and sent[1]["tools"] == sent[0]["tools"]


def test_a_failed_check_is_not_shown_and_can_be_repeated(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch, ("end_turn", fetched(), answer(step())), claude.ClaudeError("busy"),
                   ("end_turn", verdicts(steps_0="supported")))
    research_id = ask(client).json()["id"]
    got = newest(client)
    assert (got["state"], got["answer"], got["error"]) == ("unchecked", None, "busy")
    assert client.post(f"/creative/research/{research_id}/check").status_code == 200
    assert newest(client)["state"] == "done" and len(sent) == 3, "the search is not paid for again"
    assert client.post(f"/creative/research/{research_id}/check").status_code == 404


def test_a_restart_keeps_what_was_paid_for(client, db):  # noqa: F811
    analysed(db, "a")
    lost, saved = (db.start_creative_research("a", None, "", "m", 1) for _ in range(2))
    db.save_creative_research(saved, answer(), [])
    db.reserve_creative("creative_research", saved, 0.5, 10.0)
    assert db.creative_reserved_usd() == 0.5 and db.creative_spent_usd() == 0
    assert client.delete(f"/creative/research/{saved}").status_code == 404, "not while it is running"
    db.fail_creative_research()
    states = {r["id"]: r["state"] for r in db.get_creative_research("a")}
    assert states == {lost: "failed", saved: "unchecked"} and db.creative_reserved_usd() == 0
    assert db.creative_spent_usd() == 0.5, "the request that was under way may be on the bill"


def test_a_lost_answer_counts_as_spent(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    replies(monkeypatch, claude.ConnectionLost("timed out"))
    ask(client)
    lost = db.creative_spent_usd()
    assert newest(client)["state"] == "failed" and lost > 0.05 and db.creative_reserved_usd() == 0
    assert [e["what"] for e in db.get_creative_spend()] == ["lost"]
    replies(monkeypatch, claude.ConnectionLost("offline", sent=False))
    ask(client)
    assert db.creative_spent_usd() == lost, "it never left the computer"


def test_which_requests_may_have_arrived(monkeypatch):
    def fails(error):
        def request(*args, **kwargs):
            raise error
        monkeypatch.setattr(claude.requests, "request", request)
        with pytest.raises(claude.ConnectionLost) as lost:
            claude.send({}, "a key", resend=False)
        return claude.may_be_paid(lost.value)
    refused = SimpleNamespace(reason=claude.NewConnectionError(None, "refused"))
    assert not fails(requests.ConnectionError(refused)) and not fails(requests.ConnectTimeout())
    assert fails(requests.ReadTimeout()) and fails(requests.ConnectionError("reset"))


def test_the_same_page_in_another_spelling(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    replies(monkeypatch, ("end_turn", fetched(), answer(step(url="example.com/night-photos"))), ("end_turn", verdicts(steps_0="supported")))
    ask(client)
    assert newest(client)["answer"]["steps"][0]["url"] == URL, "the address that was opened"


def test_two_tabs_pay_once(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    monkeypatch.setattr(research, "threading", SimpleNamespace(Thread=lambda **kw: SimpleNamespace(start=lambda: None)))
    before = db.get_creative_research

    def slowly(*args, **kwargs):
        got = before(*args, **kwargs)
        time.sleep(0.05)
        return got
    monkeypatch.setattr(db, "get_creative_research", slowly)
    with ThreadPoolExecutor(4) as tabs:
        codes = sorted(tabs.map(lambda _: ask(client).status_code, range(4)))
    assert codes == [200, 409, 409, 409]


def test_a_project_takes_its_research_with_it(client, db):  # noqa: F811
    project = db._add_project(idea("a", title="Night walk"), "app")
    research_id = db.start_creative_research(None, project, "How?", "m", 1)
    assert client.delete(f"/creative/projects/{project}").status_code == 409, "not while it is being paid for"
    db.save_creative_research(research_id, answer(), [{"url": URL, "title": "", "text": PAGE}])
    db.finish_creative_research(research_id, answer())
    assert client.delete(f"/creative/projects/{project}").status_code == 200
    assert not db.get_creative_research(project_id=project)
    assert db._conn.execute("SELECT COUNT(*) FROM creative_sources").fetchone()[0] == 0


def test_the_limit_holds(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch)
    db.log_creative_spend("look", "m", 9.9)
    ask(client)
    assert "limit" in newest(client)["error"] and not sent
    db.log_creative_spend("look", "m", 1.0)
    assert ask(client).status_code == 409


def test_without_pictures_nothing_is_guessed(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    sent = replies(monkeypatch)

    def gone(shortcode):
        raise FileNotFoundError("no media")
    monkeypatch.setattr(measure, "measure_post", gone)
    ask(client)
    assert "pictures could not be read" in newest(client)["error"] and not sent


def test_a_step_of_a_project(client, db, monkeypatch):  # noqa: F811
    analysed(db, "a")
    project = db._add_project(idea("a", "NEW", title="Night walk"), "app")
    assert client.post("/creative/research", json={"project_id": project}).status_code == 400, "a question is needed"
    sent = replies(monkeypatch, ("end_turn", answer(step("Tape it.", "proposed", "", ""))))
    assert client.post("/creative/research", json={"project_id": project, "question": "How do I bind it?"}).status_code == 200
    text = sent[0]["messages"][0]["content"][0]["text"]
    assert "How do I bind it?" in text and "Night walk" in text
    got = newest(client, project_id=project)
    assert got["question"] == "How do I bind it?" and client.get("/creative/research", params={"shortcode": "a"}).json()["research"] == []
    assert client.delete(f"/creative/research/{got['id']}").status_code == 200


def test_what_can_be_asked(client, db):  # noqa: F811
    analysed(db, "a", "hidden")
    db._conn.execute("UPDATE analyses SET is_hidden = 1 WHERE shortcode = 'hidden'")
    assert ask(client, shortcode="hidden").status_code == 404 and ask(client, shortcode="nope").status_code == 404
    assert client.get("/creative/research", params={"shortcode": "hidden"}).status_code == 404
    assert client.get("/creative/research").status_code == 400
    assert ask(client, shortcode="").status_code == 404
    assert client.post("/creative/research", json={"shortcode": "a", "project_id": 1}).status_code == 400
    db.start_creative_research("a", None, "", "m", 1)
    assert ask(client).status_code == 409, "one at a time"


def test_pages_that_were_really_read():
    failed = {"type": "web_fetch_tool_result", "tool_use_id": "s", "content": {"type": "web_fetch_tool_result_error", "error_code": "url_not_accessible"}}
    pages = research.pages_read([{"type": "text", "text": "x"}, failed, fetched(), fetched("https://x.org/a.pdf", "JVBERi0", "base64"),
                                 fetched("javascript:alert(1)")])
    assert [p["url"] for p in pages.values()] == [URL]
    assert research._same("https://Example.com/a/?b=1#c") == research._same("http://www.example.com/a?b=1")
