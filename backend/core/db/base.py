"""
Shared pieces of the database layer: the database path, the analysis
version and its history, the SQL fragments for sensitive-folder filtering,
and the @_write decorator every writing method uses.

core/database.py assembles the Database class from the mixins in this
package; each mixin imports what it needs from here.
"""

import functools
import sqlite3
import os
from pathlib import Path

from core.env_file import BACKEND_DIR
from core.sensitive import sensitive_collection_names

# Database file path can be overridden for Docker deployments
DB_PATH = Path(os.getenv("DATABASE_PATH", str(BACKEND_DIR / 'serendipid.db')))

# Shortcodes of every post in a sensitive Instagram folder (core/sensitive.py),
# as a subquery — membership lives in collections.post_ids (a JSON array), so
# this is computed live from that table on every query rather than stored on
# the analyses row, and a folder import picks it up with no extra write.
# Built per call from the configured list (core/app_config.py) so a config
# import takes effect without a restart. Names are inlined as escaped SQL
# string literals; SQLite accepts an empty IN () list.
def _sensitive_names_sql() -> str:
    return ", ".join("'" + n.replace("'", "''") + "'" for n in sorted(sensitive_collection_names()))


def _sensitive_shortcodes_sql() -> str:
    return (
        "SELECT j.value FROM collections c, "
        "json_each(CASE WHEN json_valid(c.post_ids) THEN c.post_ids ELSE '[]' END) j "
        f"WHERE lower(trim(c.name)) IN ({_sensitive_names_sql()})"
    )


def _is_sensitive_column() -> str:
    return f"(shortcode IN ({_sensitive_shortcodes_sql()})) AS is_sensitive"

# Bump this whenever a change to the analysis pipeline is significant enough
# that previously-saved posts are worth a human re-look (e.g. a prompt
# rewrite, a taxonomy overhaul). Every post saved by the pipeline is stamped
# with the version current at save time; any post whose stamped version is
# behind this constant is flagged 'needs_review' so the frontend can surface
# it as a review queue — without forcing a costly automatic re-analysis.
#   1 — 2026-08-08: category taxonomy overhaul (multi-label, ~20 categories
#       replacing the old rigid 9-category forced single-choice).
#   2 — 2026-08-08: added content language detection (English/German/Italian/
#       Spanish/other/no dialogue), derived from audio transcription + on-screen
#       text — explicitly not from the post caption, which is unreliable.
#   3 — 2026-08-08: post media (video/audio/thumbnail) is now relocated to
#       permanent storage under media/<shortcode>/ instead of being left in
#       temp/. Posts stamped below this version have no media_files recorded
#       — their original download still sits in temp/ (or is gone) and needs
#       a migration pass before a "watch original video" screen can use them.
#   4 — 2026-08-09: added 4 categories for conspiracy/surveillance and
#       lifestyle/health content the taxonomy didn't cover: "surveillance,
#       psyops & government conspiracy", "lifestyle & clean living",
#       "ai ethics & tech skepticism", "environment & sustainability".
#   5 — 2026-08-09: added 7 categories for personal/lifestyle content the
#       taxonomy didn't cover: "fashion & style", "beauty & skincare",
#       "money & finance", "home & interior design", "relationships &
#       dating", "pets & animals", "career & productivity".
#   6 — 2026-08-09: added importance scoring — a 1-5 rating of how much
#       lasting/reusable value a post has (see core/importance.py), so posts
#       can be sorted by "worth revisiting" instead of only by recency.
#       Posts stamped below this version have no importance score yet; run
#       scripts/score_importance.py to backfill them without a full re-analysis.
#   7 — 2026-08-09: fixed caption/media mismatch handling in the summary
#       prompt (main.py generate_final_summary). Some accounts pair a caption
#       about one topic with an unrelated "hook" video purely to farm reach;
#       the model now explicitly classifies the caption against the visual/
#       audio/text analysis as CONSISTENT, GENUINE MISMATCH, or UNCLEAR
#       before writing the title/summary/tags, instead of a single buried
#       instruction the model was prone to ignore in favor of the caption.
#       Thin/generic media (a short clip, a single ambient shot) is treated
#       as UNCLEAR and still trusts the caption normally — only media that
#       affirmatively shows a different, specific, self-contained subject
#       counts as a mismatch. On a genuine mismatch, the summary now states
#       the discrepancy instead of silently building the title/tags from an
#       unrelated caption. Posts stamped below this version may have a
#       title/summary built from a mismatched caption without any indication
#       of the mismatch; re-flagged for review, but fixing requires a full
#       re-analysis (re-download + re-run the pipeline), not a cheap backfill.
#   8 — 2026-08-10: fixed importance scoring going out on its own. Importance
#       is now scored in a dedicated LLM call (core/importance.py's
#       build_importance_prompt() + ModelRouter.generate_importance_text())
#       instead of being one field in the combined title/summary/tags/...
#       prompt, and that call is pinned to OpenAI GPT-4.1 specifically rather
#       than whichever provider the latency-ranked router happened to answer
#       fastest. The rubric also gained an explicit guard against charged
#       political/emotional vocabulary reading as depth — a real miss where
#       a meme that only named a political irony scored higher than a video
#       that actually explained a law's mechanism prompted this. Posts
#       stamped below this version have importance scores from the old,
#       demonstrably inconsistent method; run
#       `python scripts/score_importance.py --force` to re-score every post
#       (not just unscored ones) without a full re-analysis.
#   9 — 2026-10-30: the combined-summary prompt (core/summary_parser.py
#       build_final_summary_prompt()) only passed the first 400 characters
#       of the audio transcript to the model, so most talking-head reels got
#       summaries/titles/tags built from speech cut off mid-sentence (the full
#       transcript was always stored — only the prompt was truncated). Now
#       3000. Unlike earlier bumps, only actually-affected posts are flagged:
#       on startup, version-8 posts whose stored transcript fits within the
#       old cap are restamped to 9 (see the migration in _create_tables), so
#       only truncated ones land in needs_review. Their rescan rebuilds the
#       summary from the stored transcript and re-scores importance, since
#       the old score was judged from the truncated summary.
# This history is also kept queryable in the analysis_changelog table (see
# _seed_changelog() below) rather than only living as a comment.
CURRENT_ANALYSIS_VERSION = 9

# The transcript cap build_final_summary_prompt() used through version 8 —
# a post whose stored audio_transcription is longer than this had its
# summary built from a truncated transcript.
PRE_V9_TRANSCRIPT_PROMPT_CAP = 400


def _write(method):
    """Marks a Database method that writes: serializes it against every
    other writer and guarantees it ends with no open transaction.

    Nearly every method here follows `execute(...); commit()` inside a
    try/except that swallows the error and returns a falsy value — so a
    statement that failed midway used to leave its transaction open, to be
    committed by whichever unrelated write came next. The outermost @_write
    call now rolls that back. Only the outermost: a nested writer returning
    early must not undo what its caller has pending."""
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self._write_lock:
            self._write_depth += 1
            try:
                return method(self, *args, **kwargs)
            finally:
                self._write_depth -= 1
                conn = self._conn
                if self._write_depth == 0 and conn is not None and conn.in_transaction:
                    try:
                        conn.rollback()
                    except sqlite3.Error:
                        pass
    return wrapper


# A post's embedding lives in the post_embeddings side table (see its comment
# in core/db/schema.py). A row that predates that table — one
# scripts/migrations/externalize_blobs.py hasn't moved yet — still has it in
# analyses.embedding, so every read goes through this expression. '' = none.
EMBEDDING_SQL = (
    "COALESCE((SELECT pe.embedding FROM post_embeddings pe "
    "WHERE pe.shortcode = analyses.shortcode), analyses.embedding, '')"
)


# The date given to ratings made before analyses.rated_at existed (the
# library owner's choice) — see run_startup_maintenance().
LEGACY_RATING_DATE = "2026-09-04T00:00:00"
