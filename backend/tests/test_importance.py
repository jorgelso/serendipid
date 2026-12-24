"""Reading the 1-5 score out of a model's reply."""

import pytest

from core.importance import parse_importance, parse_importance_reason


@pytest.mark.parametrize(
    "raw, score",
    [
        ("4: teaches a complete technique", 4),
        ("**3**: fine", 3),
        ("Score: 5 - a developed argument", 5),
        ("I'd give this a 3.", 3),
        ("<think>maybe 1 or 2, it has 2 ideas</think>\n4: solid walkthrough", 4),
        ("2/5: a meme", 2),
        ("", None),
        (None, None),
        ("no number here", None),
        ("7: out of range", None),
        ("The clip is 30 seconds long and shallow.", None),
    ],
)
def test_parse_importance(raw, score):
    assert parse_importance(raw) == score


def test_reason_is_the_text_after_the_score():
    assert parse_importance_reason("4: teaches a complete technique") == "teaches a complete technique"


def test_reasoning_block_is_not_mistaken_for_the_answer():
    raw = "<think>I count 2 claims, 1 example</think>\n5: explains the mechanism end to end"
    assert parse_importance(raw) == 5
    assert parse_importance_reason(raw) == "explains the mechanism end to end"


def test_score_out_of_five():
    assert parse_importance("4 out of 5, because it is thorough") == 4
    assert parse_importance_reason("2/5: a meme") == "a meme"
