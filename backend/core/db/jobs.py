"""
Job tables: Instagram-export import jobs, first-analysis batch jobs and rescan batch jobs.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

from datetime import datetime
from core.db.base import _write


class JobsMixin:
    # ------------------------------------------------------------------
    # import_jobs — background runs of scripts/import_saved_instagram.py
    # (or _by_collection.py) kicked off from serendipid-web's /import page.
    # See api.py's /instagram-export/* routes.
    # ------------------------------------------------------------------

    @_write
    def create_import_job(self, job_id, mode, priority_folder, reverse_collections, export_filename):
        """Create a new 'running' import job row. Returns the saved dict, or None on failure."""
        if not self.is_connected():
            return None
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO import_jobs "
                "(id, mode, priority_folder, reverse_collections, export_filename, status, started_at) "
                "VALUES (?, ?, ?, ?, ?, 'running', ?)",
                (job_id, mode, priority_folder, int(reverse_collections), export_filename, now)
            )
            self._conn.commit()
            return self.get_import_job(job_id)
        except Exception as e:
            print(f"[WARNING]  Error creating import job: {e}")
            return None

    @_write
    def update_import_job(self, job_id, **fields) -> bool:
        """Generic column setter for an import job — used both to append to
        log_tail as the subprocess streams output and to set the terminal
        status/error/finished_at once it exits."""
        if not self.is_connected() or not fields:
            return False
        try:
            columns = ", ".join(f"{col} = ?" for col in fields)
            values = list(fields.values()) + [job_id]
            cur = self._conn.execute(f"UPDATE import_jobs SET {columns} WHERE id = ?", values)
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error updating import job: {e}")
            return False

    def get_import_job(self, job_id):
        """Return a single import job row, or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM import_jobs WHERE id = ?", (job_id,))
            row = cur.fetchone()
            return dict(row) if row else None
        except Exception as e:
            print(f"[WARNING]  Error getting import job: {e}")
            return None

    def list_import_jobs(self, limit=20) -> list:
        """Return the most recent import jobs, newest first."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT * FROM import_jobs ORDER BY started_at DESC LIMIT ?", (limit,)
            )
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error listing import jobs: {e}")
            return []

    @_write
    def mark_stale_import_jobs_failed(self) -> int:
        """Flip any job still 'running' from before the last server restart
        to 'failed' — the OS subprocess dies with the parent process, so a
        'running' row surviving a restart is always stale. The underlying
        scripts/import_state.json resumable state isn't touched, so simply
        starting a new job against the same export file picks up right
        where it left off. Called once on backend startup. Returns the
        number of rows updated."""
        if not self.is_connected():
            return 0
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.execute(
                "UPDATE import_jobs SET status = 'failed', error = ?, finished_at = ? "
                "WHERE status = 'running'",
                ("Interrupted by server restart", now)
            )
            self._conn.commit()
            return cur.rowcount
        except Exception as e:
            print(f"[WARNING]  Error marking stale import jobs failed: {e}")
            return 0

    # ==================== BATCH PROCESSING (ANALYSIS_MODE=batch) ====================

    @_write
    def _enqueue_batch_job_entry(self, shortcode: str, url: str, content_type: str,
                                  phase: str, batch_id_column: str, batch_id: str,
                                  state_json: str) -> bool:
        """
        Shared implementation for the two possible entry points into the
        batch_jobs state machine (enqueue_analysis_batch_job /
        enqueue_batch_job below) — both record a freshly-submitted OpenAI
        Batch API job and mark the item as in-flight in processing_queue
        (status='batch') so it's excluded from get_queue()/get_processing()
        without being lost from view entirely.
        """
        if not self.is_connected():
            return False
        if batch_id_column not in ("analysis_batch_id", "summary_batch_id"):
            raise ValueError(f"Invalid entry-point batch id column: {batch_id_column}")
        # batch_id_column is a fixed, code-controlled value (never user input,
        # validated above), so it's safe to interpolate as a column name.
        # analysis_val/summary_val are computed here (not via SQL CASE WHEN)
        # since batch_id_column is already known in Python at this point.
        analysis_val = batch_id if batch_id_column == "analysis_batch_id" else None
        summary_val = batch_id if batch_id_column == "summary_batch_id" else None
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute("""
                INSERT INTO batch_jobs
                    (shortcode, url, content_type, phase, analysis_batch_id,
                     summary_batch_id, state_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(shortcode) DO UPDATE SET
                    url                  = excluded.url,
                    content_type         = excluded.content_type,
                    phase                = excluded.phase,
                    analysis_batch_id    = excluded.analysis_batch_id,
                    summary_batch_id     = excluded.summary_batch_id,
                    importance_batch_id  = NULL,
                    embedding_batch_id   = NULL,
                    state_json           = excluded.state_json,
                    updated_at           = excluded.updated_at,
                    last_error           = NULL
            """, (shortcode, url, content_type, phase, analysis_val, summary_val,
                  state_json, now, now))
            self._conn.execute("""
                INSERT INTO processing_queue
                    (shortcode, url, content_type, status, position, added_at, started_at, updated_at)
                VALUES (?, ?, ?, 'batch', 0, ?, ?, ?)
                ON CONFLICT(shortcode) DO UPDATE SET
                    status     = 'batch',
                    started_at = excluded.started_at,
                    updated_at = excluded.updated_at
            """, (shortcode, url, content_type, now, now, now))
            self._conn.commit()
            print(f"📦 Submitted batch job for {shortcode} ({phase}): {batch_id}")
            return True
        except Exception as e:
            print(f"[WARNING]  Error enqueuing batch job: {e}")
            return False

    def enqueue_analysis_batch_job(self, shortcode: str, url: str, content_type: str,
                                    analysis_batch_id: str, state_json: str) -> bool:
        """Entry point when a reel has video/image files and/or an info.txt
        to analyze: one bundled batch job (one vision request per file, plus
        one text-analysis request), phase='analysis_pending'."""
        return self._enqueue_batch_job_entry(
            shortcode, url, content_type, "analysis_pending",
            "analysis_batch_id", analysis_batch_id, state_json
        )

    def enqueue_batch_job(self, shortcode: str, url: str, content_type: str,
                           summary_batch_id: str, state_json: str) -> bool:
        """Entry point for the rare reel with nothing to visually/textually
        analyze (no media, no info.txt) — skips straight to
        phase='summary_pending' with empty visual/text content, same as the
        immediate pipeline would produce for such a post."""
        return self._enqueue_batch_job_entry(
            shortcode, url, content_type, "summary_pending",
            "summary_batch_id", summary_batch_id, state_json
        )

    def get_batch_jobs(self, phase: str = None):
        """Return batch_jobs rows, optionally filtered by phase."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            if phase:
                cur.execute("SELECT * FROM batch_jobs WHERE phase = ? ORDER BY created_at", (phase,))
            else:
                cur.execute("SELECT * FROM batch_jobs ORDER BY created_at")
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting batch jobs: {e}")
            return []

    @_write
    def advance_batch_job(self, shortcode: str, phase: str,
                           summary_batch_id: str = None,
                           importance_batch_id: str = None,
                           embedding_batch_id: str = None,
                           state_json: str = None) -> bool:
        """Move a batch job to a new phase — either 'analysis_pending' ->
        'summary_pending' (pass summary_batch_id) or 'summary_pending' ->
        'scoring_pending' (pass importance_batch_id/embedding_batch_id) —
        recording whichever follow-up batch id(s) this transition produced
        and the enriched resume state. Each id column is only touched when
        explicitly passed (COALESCE against its current value), so advancing
        to scoring_pending doesn't clobber the summary_batch_id already set
        by the previous transition."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute("""
                UPDATE batch_jobs
                SET phase = ?,
                    summary_batch_id = COALESCE(?, summary_batch_id),
                    importance_batch_id = COALESCE(?, importance_batch_id),
                    embedding_batch_id = COALESCE(?, embedding_batch_id),
                    state_json = COALESCE(?, state_json),
                    updated_at = ?
                WHERE shortcode = ?
            """, (phase, summary_batch_id, importance_batch_id, embedding_batch_id,
                  state_json, now, shortcode))
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error advancing batch job: {e}")
            return False

    @_write
    def mark_batch_job_error(self, shortcode: str, error: str) -> bool:
        """Best-effort observability write — does not change phase."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE batch_jobs SET last_error = ?, updated_at = ? WHERE shortcode = ?",
                (error, now, shortcode)
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error recording batch job error: {e}")
            return False

    @_write
    def delete_batch_job(self, shortcode: str) -> bool:
        """Remove a batch_jobs row on final success or hard failure."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute("DELETE FROM batch_jobs WHERE shortcode = ?", (shortcode,))
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error deleting batch job: {e}")
            return False

    # ==================== RESCAN BATCH PROCESSING ====================
    # Mirrors the batch_jobs methods above exactly in shape — see
    # rescan_batch_jobs's comment in _create_tables for why this is a
    # separate table rather than a variant of batch_jobs. Unlike
    # enqueue_batch_job(), this does NOT touch processing_queue: a rescan
    # never put the shortcode in processing_queue as status='batch' (it
    # isn't first-analysis machinery), it was there as plain
    # status='processing' while scripts/rescan_post.py did its local work —
    # so this instead just removes that row (remove_from_queue), and
    # GET /queue-status surfaces in-flight rescan batches from
    # get_rescan_batch_jobs() directly instead.

    @_write
    def enqueue_rescan_batch_job(self, shortcode: str, url: str, content_type: str,
                                  summary_batch_id: str, state_json: str) -> bool:
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute("""
                INSERT INTO rescan_batch_jobs
                    (shortcode, url, content_type, phase, summary_batch_id,
                     state_json, created_at, updated_at)
                VALUES (?, ?, ?, 'summary_pending', ?, ?, ?, ?)
                ON CONFLICT(shortcode) DO UPDATE SET
                    url                 = excluded.url,
                    content_type        = excluded.content_type,
                    phase               = 'summary_pending',
                    summary_batch_id    = excluded.summary_batch_id,
                    importance_batch_id = NULL,
                    embedding_batch_id  = NULL,
                    state_json          = excluded.state_json,
                    updated_at          = excluded.updated_at,
                    last_error          = NULL
            """, (shortcode, url, content_type, summary_batch_id, state_json, now, now))
            self._conn.commit()
            self.remove_from_queue(shortcode)
            print(f"📦 Submitted rescan batch job for {shortcode}: {summary_batch_id}")
            return True
        except Exception as e:
            print(f"[WARNING]  Error enqueuing rescan batch job: {e}")
            return False

    def get_rescan_batch_jobs(self, phase: str = None):
        """Return rescan_batch_jobs rows, optionally filtered by phase."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            if phase:
                cur.execute("SELECT * FROM rescan_batch_jobs WHERE phase = ? ORDER BY created_at", (phase,))
            else:
                cur.execute("SELECT * FROM rescan_batch_jobs ORDER BY created_at")
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting rescan batch jobs: {e}")
            return []

    def get_rescan_batch_jobs_by_summary_batch_id(self, summary_batch_id: str):
        """The grouping query core/rescan_batch_processor.py uses to advance
        every shortcode sharing one OpenAI batch job together, rather than
        one at a time."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT * FROM rescan_batch_jobs WHERE summary_batch_id = ? ORDER BY created_at",
                (summary_batch_id,)
            )
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting rescan batch jobs by summary_batch_id: {e}")
            return []

    @_write
    def advance_rescan_batch_job(self, shortcode: str, phase: str,
                                  importance_batch_id: str = None,
                                  embedding_batch_id: str = None,
                                  state_json: str = None) -> bool:
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute("""
                UPDATE rescan_batch_jobs
                SET phase = ?, importance_batch_id = ?, embedding_batch_id = ?,
                    state_json = COALESCE(?, state_json), updated_at = ?
                WHERE shortcode = ?
            """, (phase, importance_batch_id, embedding_batch_id, state_json, now, shortcode))
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error advancing rescan batch job: {e}")
            return False

    @_write
    def mark_rescan_batch_job_error(self, shortcode: str, error: str) -> bool:
        """Best-effort observability write — does not change phase."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE rescan_batch_jobs SET last_error = ?, updated_at = ? WHERE shortcode = ?",
                (error, now, shortcode)
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error recording rescan batch job error: {e}")
            return False

    @_write
    def delete_rescan_batch_job(self, shortcode: str) -> bool:
        """Remove a rescan_batch_jobs row on final success or failure. On
        failure this deliberately does NOT touch the analyses row — see
        backend/CLAUDE.md's "Rescan pipeline" section for why that's correct
        here even though delete_batch_job's first-analysis equivalent
        re-queues a real retry."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute("DELETE FROM rescan_batch_jobs WHERE shortcode = ?", (shortcode,))
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error deleting rescan batch job: {e}")
            return False
