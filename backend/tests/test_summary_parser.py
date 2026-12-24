"""Parsing of analyzer output and of the combined summary."""

from core.summary_parser import _clean_audio, _clean_text, _clean_visual, _extract_section, parse_summary

SUMMARY = """📌 **TITLE:** How to sharpen a knife

📝 SUMMARY: Use a whetstone at a steady angle.
Finish on the fine side.

🏷️ TAGS: #knife #sharpening, #kitchen

🎵 MUSIC: Original audio

📂 CATEGORY: Other

🌐 LANGUAGE: English
"""


def test_section_is_extracted_up_to_the_next_divider():
    output = "banner\n📝 ANALYSIS:\n-----\nA person cooks.\nSecond line.\n=====\nfooter"
    assert _clean_visual(output) == "A person cooks.\nSecond line."


def test_missing_marker_gives_empty_text_not_the_raw_output():
    # An analyzer that crashed prints an error and no result section. That
    # error text must never be stored as the analysis.
    crashed = "Traceback (most recent call last):\n  ...\nRuntimeError: model unavailable"
    assert _extract_section(crashed, "📝 ANALYSIS:") == ""
    assert _clean_visual(crashed) == ""
    assert _clean_audio(crashed) == ""
    assert _clean_text(crashed) == ""


def test_parse_summary_reads_every_field():
    title, summary, tags, music, category, language = parse_summary(SUMMARY)
    assert title == "How to sharpen a knife"
    assert summary == "Use a whetstone at a steady angle. Finish on the fine side."
    assert tags == ["#knife", "#sharpening", "#kitchen"]
    assert music == "Original audio"
    assert category
    assert isinstance(language, list)


def test_parse_summary_of_an_error_message_has_no_title_or_summary():
    title, summary, *_ = parse_summary("All text models failed. Last error: 429")
    assert title == "" and summary == ""
