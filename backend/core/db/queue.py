"""
The processing queue: admission, processing state, the retry queue and the queue overview.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import json
from datetime import datetime
from core.db.base import _write


class QueueMixin:
    
    # ==================== RETRY QUEUE ====================

    @_write
    def queue_for_retry(self, shortcode: str, url: str, content_type: str,
                        reason: str, retry_hours: float = 24.0) -> bool:
        """
        Schedule an item to be retried after `retry_hours` from now.
        Sets status='retry' and populates retry_after, reason, content_type.
        Returns True on success.
        """
        if not self.is_connected():
            return False
        try:
            from datetime import timezone, timedelta
            now      = datetime.utcnow()
            retry_at = (now + timedelta(hours=retry_hours)).isoformat()
            now_str  = now.isoformat()

            with self._write_lock:
                # Get current attempts count
                cur = self._conn.cursor()
                cur.execute(
                    "SELECT attempts FROM processing_queue WHERE shortcode = ?", (shortcode,)
                )
                row = cur.fetchone()
                attempts = (row["attempts"] or 0) + 1 if row else 1

                self._conn.execute("""
                    INSERT INTO processing_queue
                        (shortcode, url, content_type, status, position,
                         added_at, updated_at, retry_after, attempts, reason)
                    VALUES (?, ?, ?, 'retry', 0, ?, ?, ?, ?, ?)
                    ON CONFLICT(shortcode) DO UPDATE SET
                        url          = excluded.url,
                        content_type = excluded.content_type,
                        status       = 'retry',
                        updated_at   = excluded.updated_at,
                        retry_after  = excluded.retry_after,
                        attempts     = excluded.attempts,
                        reason       = excluded.reason
                """, (shortcode, url, content_type, now_str, now_str,
                      retry_at, attempts, reason))
                self._conn.commit()
            print(f"⏰ Queued for retry in {retry_hours:g}h: {shortcode} ({reason})")
            return True
        except Exception as e:
            print(f"[WARNING]  Error queuing for retry: {e}")
            return False

    def get_retry_ready(self):
        """Return retry items whose retry_after time has passed."""
        if not self.is_connected():
            return []
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.cursor()
            cur.execute("""
                SELECT shortcode, url, content_type, reason, attempts, retry_after
                FROM processing_queue
                WHERE status = 'retry' AND retry_after <= ?
                ORDER BY retry_after
            """, (now,))
            return [
                {
                    "shortcode":    r["shortcode"],
                    "url":          r["url"],
                    "content_type": r["content_type"],
                    "reason":       r["reason"],
                    "attempts":     r["attempts"],
                    "retry_after":  r["retry_after"],
                }
                for r in cur.fetchall()
            ]
        except Exception as e:
            print(f"[WARNING]  Error getting retry-ready items: {e}")
            return []

    def get_retry_queue(self):
        """Return all items currently awaiting retry (status='retry')."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("""
                SELECT shortcode, url, content_type, reason, attempts,
                       retry_after, added_at
                FROM processing_queue
                WHERE status = 'retry'
                ORDER BY retry_after
            """)
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting retry queue: {e}")
            return []

    def get_queue_overview(self):
        """Every processing_queue row that hasn't finished, with the full
        context the admin "needs attention" view needs in one query.

        get_processing()/get_queue()/get_retry_queue() each return a
        different subset with a different column list (and get_processing()
        returns bare shortcodes, no URL), which is fine for their callers
        but can't answer "show me everything that is stuck". This returns
        every non-terminal status in one pass instead — a finished item is
        deleted from this table by remove_from_queue(), so "still here" is
        exactly "not done".
        """
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("""
                SELECT shortcode, url, status, content_type, reason, attempts,
                       retry_after, added_at, updated_at, started_at, position
                FROM processing_queue
                WHERE status IN ('queued', 'processing', 'retry', 'batch')
                ORDER BY
                    CASE status
                        WHEN 'processing' THEN 0
                        WHEN 'queued'     THEN 1
                        WHEN 'batch'      THEN 2
                        ELSE 3
                    END,
                    position, retry_after
            """)
            return [dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting queue overview: {e}")
            return []

    def get_queue_status(self, shortcode: str):
        """Return one shortcode's processing_queue status, or None if absent.

        A PK lookup, deliberately cheaper than get_processing()/get_queue()/
        get_batch_jobs() for the "is this specific reel already in flight?"
        admission check — which runs on every /analyze request.
        """
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT status FROM processing_queue WHERE shortcode = ?", (shortcode,)
            )
            row = cur.fetchone()
            return row["status"] if row else None
        except Exception as e:
            print(f"[WARNING]  Error getting queue status for {shortcode}: {e}")
            return None

    def get_analyzed_shortcodes(self) -> set:
        """Every shortcode that has a saved row in `analyses`.

        Used to tell "still stuck" apart from "already analyzed by some
        other path" when reconciling the resumable importer's state file
        against reality — that file only learns a post succeeded on the
        next run of the import script that touches it.
        """
        if not self.is_connected():
            return set()
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT shortcode FROM analyses")
            return {r["shortcode"] for r in cur.fetchall()}
        except Exception as e:
            print(f"[WARNING]  Error getting analyzed shortcodes: {e}")
            return set()

    def get_deleted_shortcodes(self) -> set:
        """Every shortcode the user has deleted (soft-delete sync log).

        A deleted post that a stale import-state file still lists as
        pending must not be presented as work to redo.
        """
        if not self.is_connected():
            return set()
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT shortcode FROM deleted_log")
            return {r["shortcode"] for r in cur.fetchall()}
        except Exception as e:
            print(f"[WARNING]  Error getting deleted shortcodes: {e}")
            return set()

    # ==================== QUEUE MANAGEMENT ====================

    @_write
    def add_to_queue(self, shortcode, url, caption=None, hashtags=None, date_saved=None,
                     media_folder=None, force=False):
        """Add item to processing queue. Returns queue position (1-based), or -1 on error.

        caption/hashtags/date_saved: optional client-supplied hint (see
        AnalyzeRequest), persisted so queue_worker can still forward it to
        main.py once this item is eventually picked up — otherwise it's
        silently lost for any request that arrives while the server is busy.

        media_folder: manually uploaded media to analyze instead of
        downloading (POST /manual-upload). Unlike the fields above, an
        omitted value here does NOT clear a stored one — the retry drain
        re-queues with `add_to_queue(shortcode, url)` and nothing else, and
        wiping the folder there would turn a queued manual upload back into
        the download attempt it was meant to replace.
        """
        if not self.is_connected():
            return -1
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT status, position FROM processing_queue WHERE shortcode = ?", (shortcode,)
            )
            existing = cur.fetchone()
            if existing:
                if existing["status"] == "queued":
                    return existing["position"]
                if existing["status"] == "processing":
                    return 0

            cur.execute(
                "SELECT MAX(position) FROM processing_queue WHERE status = 'queued'"
            )
            row = cur.fetchone()
            position = (row[0] + 1) if row[0] is not None else 1

            now = datetime.utcnow().isoformat()
            hashtags_json = json.dumps(hashtags) if hashtags else ''
            # An omitted caption/hashtags/date_saved/media_folder/force never
            # clears what the row already holds: the retry drain and
            # POST /queue/retry/flush re-queue with add_to_queue(shortcode,
            # url) and nothing else, and blanking these there would save the
            # retried post without its real save date or source caption.
            with self._write_lock:
                self._conn.execute("""
                    INSERT INTO processing_queue (shortcode, url, status, position, added_at, updated_at, caption, hashtags, date_saved, media_folder, force)
                    VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(shortcode) DO UPDATE SET
                        url          = excluded.url,
                        status       = 'queued',
                        position     = excluded.position,
                        updated_at   = excluded.updated_at,
                        caption      = CASE WHEN excluded.caption != '' THEN excluded.caption ELSE processing_queue.caption END,
                        hashtags     = CASE WHEN excluded.hashtags != '' THEN excluded.hashtags ELSE processing_queue.hashtags END,
                        date_saved   = CASE WHEN excluded.date_saved IS NOT NULL THEN excluded.date_saved ELSE processing_queue.date_saved END,
                        media_folder = CASE
                            WHEN excluded.media_folder IS NOT NULL THEN excluded.media_folder
                            ELSE processing_queue.media_folder
                        END,
                        force        = CASE WHEN excluded.force = 1 THEN 1 ELSE processing_queue.force END
                """, (shortcode, url, position, now, now, caption or '', hashtags_json, date_saved,
                      media_folder, 1 if force else 0))
                self._conn.commit()
            return position
        except Exception as e:
            print(f"[WARNING]  Error adding to queue: {e}")
            return -1

    def get_queue(self):
        """Return list of queued items ordered by position."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT shortcode, url, content_type, position, caption, hashtags, date_saved, media_folder, force "
                "FROM processing_queue WHERE status = 'queued' ORDER BY position"
            )
            result = []
            for r in cur.fetchall():
                try:
                    hashtags = json.loads(r["hashtags"]) if r["hashtags"] else []
                except (json.JSONDecodeError, TypeError):
                    hashtags = []
                result.append({
                    "shortcode": r["shortcode"],
                    "url": r["url"],
                    "content_type": r["content_type"] or '',
                    "position": r["position"],
                    "caption": r["caption"] or '',
                    "hashtags": hashtags,
                    "date_saved": r["date_saved"] or None,
                    "media_folder": r["media_folder"] or None,
                    "force": bool(r["force"]),
                })
            return result
        except Exception as e:
            print(f"[WARNING]  Error getting queue: {e}")
            return []

    def get_processing(self):
        """Return list of shortcodes currently being processed."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT shortcode FROM processing_queue WHERE status = 'processing'"
            )
            return [r["shortcode"] for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting processing items: {e}")
            return []

    @_write
    def mark_processing(self, shortcode, url=None, content_type=None, *, caption=None,
                        hashtags=None, date_saved=None, media_folder=None, force=False):
        """Mark an item as currently processing.

        Upserts rather than plain-UPDATEs: the caller may not have gone
        through add_to_queue() first (e.g. the fast path that processes a
        request immediately when the server is idle), in which case no row
        exists yet and a bare UPDATE would silently match zero rows — leaving
        get_processing() blind to it. url/content_type are only used to seed
        a new row; an existing row's url/content_type/position are left
        untouched.

        caption/hashtags/date_saved/media_folder/force are the same per-item
        context add_to_queue() persists. The fast path passes them so the
        row still carries them if main.py turns it into a scheduled retry;
        omitted (the queue worker claiming an already-queued row), whatever
        the row holds is kept.
        """
        if not self.is_connected():
            return False
        try:
            with self._write_lock:
                now = datetime.utcnow().isoformat()
                hashtags_json = json.dumps(hashtags) if hashtags else ''
                self._conn.execute("""
                    INSERT INTO processing_queue
                        (shortcode, url, content_type, status, position, added_at, started_at, updated_at,
                         caption, hashtags, date_saved, media_folder, force)
                    VALUES (?, ?, ?, 'processing', 0, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(shortcode) DO UPDATE SET
                        status       = 'processing',
                        started_at   = excluded.started_at,
                        updated_at   = excluded.updated_at,
                        caption      = CASE WHEN excluded.caption != '' THEN excluded.caption ELSE processing_queue.caption END,
                        hashtags     = CASE WHEN excluded.hashtags != '' THEN excluded.hashtags ELSE processing_queue.hashtags END,
                        date_saved   = CASE WHEN excluded.date_saved IS NOT NULL THEN excluded.date_saved ELSE processing_queue.date_saved END,
                        media_folder = CASE WHEN excluded.media_folder IS NOT NULL THEN excluded.media_folder ELSE processing_queue.media_folder END,
                        force        = CASE WHEN excluded.force = 1 THEN 1 ELSE processing_queue.force END
                """, (shortcode, url or '', content_type or '', now, now, now,
                      caption or '', hashtags_json, date_saved, media_folder, 1 if force else 0))
                self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error marking as processing: {e}")
            return False

    @_write
    def remove_from_queue(self, shortcode):
        """Remove an item from the queue and compact positions."""
        if not self.is_connected():
            return False
        try:
            with self._write_lock:
                self._conn.execute(
                    "DELETE FROM processing_queue WHERE shortcode = ?", (shortcode,)
                )
                self._conn.commit()

                cur = self._conn.cursor()
                cur.execute(
                    "SELECT shortcode FROM processing_queue "
                    "WHERE status = 'queued' ORDER BY position"
                )
                for idx, item in enumerate(cur.fetchall(), 1):
                    self._conn.execute(
                        "UPDATE processing_queue SET position = ? WHERE shortcode = ?",
                        (idx, item["shortcode"])
                    )
                self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error removing from queue: {e}")
            return False

    @_write
    def recover_interrupted_items(self):
        """
        Move items stuck in 'processing' back to 'queued' (e.g. after a crash).
        Returns the number of items recovered.
        """
        if not self.is_connected():
            return 0
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.cursor()
            cur.execute("""
                UPDATE processing_queue
                SET status = 'queued', updated_at = ?
                WHERE status = 'processing'
            """, (now,))
            count = cur.rowcount
            self._conn.commit()

            cur.execute(
                "SELECT shortcode FROM processing_queue "
                "WHERE status = 'queued' ORDER BY added_at"
            )
            for idx, item in enumerate(cur.fetchall(), 1):
                self._conn.execute(
                    "UPDATE processing_queue SET position = ? WHERE shortcode = ?",
                    (idx, item["shortcode"])
                )
            self._conn.commit()

            if count > 0:
                print(f"[RECOVERED] Recovered {count} interrupted items")
            return count
        except Exception as e:
            print(f"[WARNING]  Error recovering items: {e}")
            return 0
