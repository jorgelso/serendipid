"""Log files that outlive the terminal."""

import logging
import subprocess
import sys

import pytest

from core import run_logs


@pytest.fixture
def logs(tmp_path, monkeypatch):
    monkeypatch.setattr(run_logs, "LOGS_DIR", tmp_path / "logs")
    return tmp_path / "logs"


def _attempt(shortcode, text):
    with run_logs.open_analysis_log(shortcode) as log:
        subprocess.run([sys.executable, "-c", f"print({text!r})"], stdout=log,
                       env={"PYTHONIOENCODING": "utf-8"}, check=True)


def test_each_attempt_is_kept_and_the_newest_reason_wins(logs):
    _attempt("A1", "❌ first reason")
    _attempt("A1", "working\n❌ second reason")
    text = run_logs.analysis_log_path("A1").read_text(encoding="utf-8")
    assert "first reason" in text and "second reason" in text
    assert run_logs.last_failure_reason("A1") == "❌ second reason"


def test_old_analysis_logs_are_pruned(logs, monkeypatch):
    monkeypatch.setattr(run_logs, "MAX_ANALYSIS_LOGS", 2)
    for n in range(5):
        run_logs.open_analysis_log(f"P{n}").close()
    assert len(list((logs / "analysis").glob("*.log"))) <= 3


def test_shortcode_cannot_leave_the_folder(logs):
    assert run_logs.analysis_log_path("../../x").parent == logs / "analysis"


def test_server_log_goes_to_a_file(logs):
    root, uv = logging.getLogger(), logging.getLogger("uvicorn.error")
    before = list(root.handlers), list(uv.handlers)
    try:
        run_logs.start_file_logging()
        logging.getLogger("api_common").error("something broke")
        assert "something broke" in (logs / "backend.log").read_text(encoding="utf-8")
    finally:
        for h in set(root.handlers) - set(before[0]):
            h.close()
        root.handlers, uv.handlers = before
