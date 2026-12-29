"""
Eloquence verdicts, human approval/overrides and the eloquence batch-job table.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

from datetime import datetime
from core.db.base import _write


class EloquenceMixin:
    @_write
    def update_eloquence(self, shortcode, is_eloquent: bool, rationale: str, is_tutorial=None) -> bool:
        """Set the eloquence verdict/rationale (and optionally is_tutorial)
        for an existing post (see core/eloquence.py). Does not touch
        analysis_version — eloquence is a separate scored dimension, not
        part of the core analysis pipeline. is_tutorial is only written when
        explicitly passed (not None), so callers that score eloquence and
        tutorial-ness separately can still each write just their own field.

        A post a person marked as ignored is left alone (False), so a verdict
        from a batch submitted earlier can't undo that."""
        if not self.is_connected():
            return False
        try:
            if is_tutorial is None:
                cur = self._conn.execute(
                    "UPDATE analyses SET is_eloquent = ?, eloquence_rationale = ? "
                    "WHERE shortcode = ? AND eloquence_ignored IS NOT 1",
                    (1 if is_eloquent else 0, rationale, shortcode),
                )
            else:
                cur = self._conn.execute(
                    "UPDATE analyses SET is_eloquent = ?, eloquence_rationale = ?, is_tutorial = ? "
                    "WHERE shortcode = ? AND eloquence_ignored IS NOT 1",
                    (1 if is_eloquent else 0, rationale, 1 if is_tutorial else 0, shortcode),
                )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error updating eloquence: {e}")
            return False

    # ── eloquence_overrides (manual human corrections — see the table's
    # comment in _create_tables for why this log exists) ──

    @_write
    def override_eloquence_not_eloquent(self, shortcode: str) -> str:
        """Flip one post's is_eloquent to False as a manual human correction,
        logging the AI's prior verdict/rationale to eloquence_overrides
        first. Only logs (and only updates) when the post was actually
        eloquent — calling this on a post that's already not eloquent is a
        genuine no-op, not a fresh "correction" worth logging again.

        A post the AI never scored (is_eloquent IS NULL) is rejected outright:
        it gets the not-eloquent verdict, so it stops being a scoring
        candidate, but nothing is logged because there is no AI verdict to
        correct.

        Returns 'overridden', 'rejected_unscored', 'already_not_eloquent',
        or 'not_found'.
        """
        if not self.is_connected():
            return "not_found"
        try:
            row = self._conn.execute(
                "SELECT is_eloquent, eloquence_rationale, is_tutorial FROM analyses WHERE shortcode = ?",
                (shortcode,)
            ).fetchone()
            if row is None:
                return "not_found"
            if row["is_eloquent"] is None:
                self._conn.execute(
                    "UPDATE analyses SET is_eloquent = 0, eloquence_rationale = ?, eloquence_ignored = NULL "
                    "WHERE shortcode = ?",
                    ("Manually rejected before scoring: marked not eloquent from the web UI.", shortcode),
                )
                self._conn.commit()
                return "rejected_unscored"
            if row["is_eloquent"] != 1:
                return "already_not_eloquent"

            self._conn.execute(
                "INSERT INTO eloquence_overrides (shortcode, ai_rationale, ai_was_tutorial, overridden_at) "
                "VALUES (?, ?, ?, ?)",
                (shortcode, row["eloquence_rationale"], row["is_tutorial"], datetime.utcnow().isoformat()),
            )
            self._conn.execute(
                "UPDATE analyses SET is_eloquent = 0, eloquence_rationale = ?, eloquence_reviewed = NULL "
                "WHERE shortcode = ?",
                ("Manually overridden: marked not eloquent from the web UI.", shortcode),
            )
            self._conn.commit()
            return "overridden"
        except Exception as e:
            print(f"[WARNING]  Error overriding eloquence for {shortcode}: {e}")
            return "not_found"

    @_write
    def ignore_eloquence(self, shortcode: str) -> str:
        """Mark one post as neither eloquent nor not eloquent: it leaves the
        /eloquent page, is never offered for scoring again, and is not logged
        in eloquence_overrides (that log is the AI's mistakes; this isn't
        one). A previous verdict is kept as text in the rationale.

        Returns 'ignored', 'already_ignored' or 'not_found'.
        """
        if not self.is_connected():
            return "not_found"
        row = self._conn.execute(
            "SELECT is_eloquent, eloquence_rationale, eloquence_ignored FROM analyses WHERE shortcode = ?",
            (shortcode,)
        ).fetchone()
        if row is None:
            return "not_found"
        if row["eloquence_ignored"] == 1:
            return "already_ignored"
        rationale = "Ignored by hand: neither eloquent nor not eloquent."
        if row["is_eloquent"] is not None:
            verdict = "eloquent" if row["is_eloquent"] == 1 else "not eloquent"
            rationale += f" Previous verdict: {verdict}. {row['eloquence_rationale'] or ''}".rstrip()
        self._conn.execute(
            "UPDATE analyses SET is_eloquent = NULL, is_tutorial = NULL, eloquence_reviewed = NULL, "
            "eloquence_ignored = 1, eloquence_rationale = ? WHERE shortcode = ?",
            (rationale, shortcode),
        )
        self._conn.commit()
        return "ignored"

    def eloquence_rejected_by_hand(self, shortcode: str) -> bool:
        """Whether the current not-eloquent verdict was given by a person
        (override_eloquence_not_eloquent() writes both rationales)."""
        if not self.is_connected():
            return False
        row = self._conn.execute(
            "SELECT 1 FROM analyses WHERE shortcode = ? AND is_eloquent = 0 AND eloquence_rationale LIKE 'Manually %'",
            (shortcode,)
        ).fetchone()
        return row is not None

    @_write
    def approve_eloquence(self, shortcode: str) -> str:
        """Stamp one post as human-reviewed-and-confirmed eloquent
        (eloquence_reviewed = 1) — the "approve" half of the /eloquent
        page's per-card review, the other half being
        override_eloquence_not_eloquent(). Only meaningful for a post that
        is currently eloquent; approving anything else is refused rather
        than silently stamping a post the page would never show.

        Returns 'approved', 'already_approved', 'not_eloquent', or 'not_found'.
        """
        if not self.is_connected():
            return "not_found"
        try:
            row = self._conn.execute(
                "SELECT is_eloquent, eloquence_reviewed FROM analyses WHERE shortcode = ?",
                (shortcode,)
            ).fetchone()
            if row is None:
                return "not_found"
            if row["is_eloquent"] != 1:
                return "not_eloquent"
            if row["eloquence_reviewed"] == 1:
                return "already_approved"
            self._conn.execute(
                "UPDATE analyses SET eloquence_reviewed = 1 WHERE shortcode = ?", (shortcode,)
            )
            self._conn.commit()
            return "approved"
        except Exception as e:
            print(f"[WARNING]  Error approving eloquence for {shortcode}: {e}")
            return "not_found"

    def get_eloquence_overrides(self):
        """All logged manual eloquence corrections, newest first — for
        reviewing AI false positives to refine ELOQUENCE_PROMPT."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.execute("SELECT * FROM eloquence_overrides ORDER BY overridden_at DESC")
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error fetching eloquence overrides: {e}")
            return []

    @_write
    def update_is_tutorial(self, shortcode, is_tutorial: bool) -> bool:
        """Set whether an eloquent post is delivered as a tutorial/how-to vs.
        a speech/commentary (see core/eloquence.py's domain carve-out)."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute(
                "UPDATE analyses SET is_tutorial = ? WHERE shortcode = ?",
                (1 if is_tutorial else 0, shortcode),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating is_tutorial: {e}")
            return False

    def get_posts_for_eloquence_scoring(self, min_length: int, include_scored: bool = False):
        """Return [{shortcode, title, username, audio_transcription}, ...] for posts
        long enough to be eloquence-scoring candidates (length filtering
        only — the filler-ratio pre-filter is applied in Python by the
        caller, see core/eloquence.py's passes_prefilter()). Skips posts
        already scored (is_eloquent IS NOT NULL) unless include_scored, and
        always skips posts a person marked as ignored."""
        if not self.is_connected():
            return []
        try:
            query = "SELECT shortcode, title, username, audio_transcription FROM analyses WHERE LENGTH(audio_transcription) > ? AND eloquence_ignored IS NOT 1"
            params = [min_length]
            if not include_scored:
                query += " AND is_eloquent IS NULL"
            cur = self._conn.execute(query, params)
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting eloquence-scoring candidates: {e}")
            return []

    # ── eloquence_batch_jobs (scripts/score_eloquence.py --batch, ANALYSIS_MODE=batch) ──
    # See eloquence_batch_jobs' comment in _create_tables for why this is a
    # single-phase table with many shortcodes sharing one batch_id.

    @_write
    def enqueue_eloquence_batch_jobs(self, shortcodes: list, batch_id: str) -> bool:
        """Record one shared OpenAI batch job covering all of `shortcodes`."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.executemany("""
                INSERT INTO eloquence_batch_jobs (shortcode, batch_id, created_at, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(shortcode) DO UPDATE SET
                    batch_id   = excluded.batch_id,
                    updated_at = excluded.updated_at,
                    last_error = NULL
            """, [(sc, batch_id, now, now) for sc in shortcodes])
            self._conn.commit()
            print(f"📦 Submitted eloquence batch job for {len(shortcodes)} post(s): {batch_id}")
            return True
        except Exception as e:
            print(f"[WARNING]  Error enqueuing eloquence batch jobs: {e}")
            return False

    def get_eloquence_batch_jobs(self, batch_id: str = None):
        """Return eloquence_batch_jobs rows, optionally filtered to one shared batch_id
        (the grouping query core/eloquence_batch_processor.py uses to advance every
        shortcode sharing one OpenAI batch job together)."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            if batch_id:
                cur.execute("SELECT * FROM eloquence_batch_jobs WHERE batch_id = ? ORDER BY created_at", (batch_id,))
            else:
                cur.execute("SELECT * FROM eloquence_batch_jobs ORDER BY created_at")
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting eloquence batch jobs: {e}")
            return []

    @_write
    def mark_eloquence_batch_job_error(self, shortcode: str, error: str) -> bool:
        """Best-effort observability write — does not delete the row."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE eloquence_batch_jobs SET last_error = ?, updated_at = ? WHERE shortcode = ?",
                (error, now, shortcode)
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error recording eloquence batch job error: {e}")
            return False

    @_write
    def delete_eloquence_batch_job(self, shortcode: str) -> bool:
        """Remove an eloquence_batch_jobs row on final success or failure. On
        failure this deliberately does NOT touch the analyses row — is_eloquent
        stays NULL, so the post is simply picked up again as an unscored
        candidate on the next scripts/score_eloquence.py run."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute("DELETE FROM eloquence_batch_jobs WHERE shortcode = ?", (shortcode,))
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error deleting eloquence batch job: {e}")
            return False
