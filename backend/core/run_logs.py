"""Log files under backend/logs/, so a failure can be looked into after the
terminal is gone.

  logs/backend.log               what the server prints, with dates, except
                                 the per-request access lines; rotated
  logs/analysis/<shortcode>.log  everything main.py printed for that post,
                                 one section per attempt; newest files kept

Standard library only. The files hold captions and transcripts: they are
local and gitignored (*.log), and no route serves them.
"""

import logging
import re
from datetime import datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path

from core.env_file import BACKEND_DIR

LOGS_DIR = Path(BACKEND_DIR) / "logs"
MAX_ANALYSIS_LOGS = 500
MAX_ANALYSIS_LOG_BYTES = 2_000_000


def start_file_logging() -> None:
    """Also write the server's log to logs/backend.log. Called from the app's
    startup, never at import. Logging must not stop the server, so an
    unwritable folder is only reported."""
    try:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(LOGS_DIR / "backend.log", maxBytes=5_000_000,
                                      backupCount=5, encoding="utf-8")
    except OSError as e:
        logging.getLogger(__name__).warning("Could not open logs/backend.log: %s", e)
        return
    handler.setFormatter(logging.Formatter("%(asctime)s - %(levelname)s - %(message)s"))
    # uvicorn's own loggers don't propagate to the root one. "uvicorn.access"
    # is left out: clients poll, and it would drown everything else.
    for name in (None, "uvicorn.error"):
        logging.getLogger(name).addHandler(handler)


def analysis_log_path(shortcode: str) -> Path:
    return LOGS_DIR / "analysis" / (re.sub(r"[^A-Za-z0-9_-]", "_", shortcode)[:100] + ".log")


def open_analysis_log(shortcode: str):
    """Text file for one attempt's output, or None if it can't be opened.
    Appends, so an earlier attempt's reason survives a retry."""
    path = analysis_log_path(shortcode)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        _prune(path.parent)
        too_big = path.exists() and path.stat().st_size > MAX_ANALYSIS_LOG_BYTES
        log = open(path, "w" if too_big else "a", encoding="utf-8", errors="replace")
        log.write(f"\n===== {datetime.now():%Y-%m-%d %H:%M:%S} =====\n")
        log.flush()
        return log
    except OSError as e:
        logging.getLogger(__name__).warning("Could not open the analysis log for %s: %s", shortcode, e)
        return None


def _prune(folder: Path) -> None:
    files = sorted(folder.glob("*.log"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[MAX_ANALYSIS_LOGS:]:
        old.unlink(missing_ok=True)


def failure_reason(output: str) -> str:
    """The last line of main.py's output that looks like an error."""
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    errors = [l for l in lines if "❌" in l or "Error" in l or "failed" in l.lower()]
    return errors[-1] if errors else (output.strip()[-200:] or "Analysis failed")


def last_failure_reason(shortcode: str) -> str:
    """failure_reason() for the newest attempt in the post's log file."""
    try:
        text = analysis_log_path(shortcode).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return "unknown (no analysis log)"
    return failure_reason(re.split(r"^===== .* =====$", text, flags=re.M)[-1])[:300]
