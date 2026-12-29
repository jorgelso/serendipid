"""The look step's evidence checks and request. The model is never called."""

import json

import pytest

from core.creative import look

PACKET = {"shortcode": "abc", "caption": "Shot on film, no filter.", "transcript": "", "track": "",
          "measured": {"duration_s": 10.0}}


def where(**used):
    return {"t": [], "slide": [], "quote": "", "measure": "", **used}


def claim(text="A red lamp lights the left wall", basis="seen", scope="local", **used):
    return {"aspect": "light", "claim": text, "scope": scope, "basis": basis, "where": where(**(used or {"t": [2.0]}))}


def feel(moods=(), styles=(), themes=()):
    return {"moods": list(moods), "styles": list(styles), "themes": list(themes)}


def reading(name, basis="inferred", **used):
    return {"name": name, "shown_by": "one orange lamp in a dark room", "basis": basis, "where": where(**used)}


def raw(claims, look_and_feel=None):
    return {"role": "work", "one_line": "x", "disciplines": ["photography"], "filmed": "filmed",
            "camera_label_check": "agree", "claims": claims, "look_and_feel": look_and_feel or feel(), "techniques": [],
            "how_to_make": {"steps": [], "needs": [], "unknown": []}, "items": [], "offers": [], "not_assessable": []}


@pytest.mark.parametrize("bad, why", [
    (claim(basis="said", quote="shot on digital"), "quotation"),
    (claim(basis="seen", quote="x"), "no time"),
    (claim(basis="read", t=[1.0]), "no words"),
    (claim(basis="measured", t=[1.0]), "no measurement"),
    (claim(t=[12.0]), "outside the video"),
    (claim(slide=[1]), "does not exist"),
])
def test_statement_with_unsound_evidence_is_dropped(bad, why):
    record, dropped = look.check(raw([claim()] * 4 + [bad]), PACKET)
    assert len(record["claims"]) == 4
    assert len(dropped) == 1 and why in dropped[0]["why"]


def test_sound_statements_are_kept_without_empty_locators():
    good = [claim(), claim(basis="said", quote="shot on film"), claim("Every frame is red", scope="checked"),
            claim('A sign says "all day"')]
    record, dropped = look.check(raw(good), PACKET)
    assert not dropped
    assert record["claims"][1]["where"] == {"quote": "shot on film"}


def test_a_mood_or_style_needs_a_place_to_look_at():
    record, dropped = look.check(raw([claim()] * 4, feel(
        moods=[reading("calm", t=[2.0]), reading("eerie"), reading("lonely", t=[99.0])],
        styles=[reading(" Analog  Film ", "said", quote="shot on film"), reading("analog film", t=[1.0]), reading("y2k", "said", quote="so y2k")],
    )), PACKET)
    assert [m["name"] for m in record["look_and_feel"]["moods"]] == ["calm"]
    assert [s["name"] for s in record["look_and_feel"]["styles"]] == ["analog film"], "one spelling, once"
    assert [(d["kind"], d["name"]) for d in dropped] == [("mood", "eerie"), ("mood", "lonely"), ("style", "y2k")]


def test_too_few_sound_claims_is_an_error():
    with pytest.raises(look.LookError):
        look.check(raw([claim()] * 3), PACKET)


def test_a_post_without_images_is_refused():
    with pytest.raises(look.LookError):
        look.build_request(PACKET, [], "claude-sonnet-5-6")


def test_unfinished_response_is_refused_even_if_it_parses():
    response = {"stop_reason": "max_tokens", "content": [{"type": "text", "text": json.dumps(raw([]))}]}
    with pytest.raises(look.LookError):
        look.parse(response)
