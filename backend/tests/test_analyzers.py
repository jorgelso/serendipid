"""An analyzer that fails must exit non-zero.

main.py and scripts/rescan_post.py store an analyzer's stdout as the
analysis whenever it exits 0, so a failure that exits 0 gets its error
message saved as the post's content.
"""

import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("script", ["analyzers/visual_analyze.py", "analyzers/text_analyzer.py"])
def test_missing_file_exits_non_zero(script, tmp_path):
    result = subprocess.run(
        [sys.executable, script, str(tmp_path / "does-not-exist.mp4")],
        cwd=BACKEND_DIR, capture_output=True, text=True, timeout=120,
    )
    assert result.returncode != 0
