"""
Study guides, their collections, and the study-guide reel signal.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import json
from datetime import datetime
from core.db.base import _sensitive_shortcodes_sql, _write


class StudyGuidesMixin:
    # ------------------------------------------------------------------
    # Study guides
    # ------------------------------------------------------------------

    def _study_guide_row_to_dict(self, row):
        if row is None:
            return None
        d = dict(row)
        try:
            d['shortcodes'] = json.loads(d.get('shortcodes') or '[]')
        except Exception:
            d['shortcodes'] = []
        try:
            d['excluded_shortcodes'] = json.loads(d.get('excluded_shortcodes') or '[]')
        except Exception:
            d['excluded_shortcodes'] = []
        return d

    @_write
    def create_study_guide(self, title, content, shortcodes, excluded_shortcodes=None, source_label=None,
                            collection_id=None, role='final', position=0, model=None):
        """Persist a generated study guide. Returns the saved dict, or None on failure."""
        if not self.is_connected():
            return None
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.execute(
                "INSERT INTO study_guides "
                "(title, content, shortcodes, excluded_shortcodes, source_label, created_at, collection_id, role, position, model) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (title, content, json.dumps(shortcodes), json.dumps(excluded_shortcodes or []), source_label, now,
                 collection_id, role, position, model)
            )
            self._conn.commit()
            return self.get_study_guide(cur.lastrowid)
        except Exception as e:
            print(f"[WARNING]  Error creating study guide: {e}")
            return None

    def get_study_guides(self):
        """Return all study guides (across every collection), newest first."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM study_guides ORDER BY created_at DESC")
            return [self._study_guide_row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error listing study guides: {e}")
            return []

    def get_study_guide(self, study_guide_id):
        """Return a single study guide by id, or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM study_guides WHERE id = ?", (study_guide_id,))
            return self._study_guide_row_to_dict(cur.fetchone())
        except Exception as e:
            print(f"[WARNING]  Error getting study guide: {e}")
            return None

    @_write
    def delete_study_guide(self, study_guide_id):
        """Delete a single study guide (not its collection or siblings). Returns True if it existed."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute("DELETE FROM study_guides WHERE id = ?", (study_guide_id,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error deleting study guide: {e}")
            return False

    # ------------------------------------------------------------------
    # Study guide collections
    # ------------------------------------------------------------------

    @_write
    def create_study_guide_collection(self, source_label=None, status='generating', expected_guide_count=None):
        """Create a new (initially empty) study guide collection — one per
        generation request. Returns the saved dict, or None on failure."""
        if not self.is_connected():
            return None
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.execute(
                "INSERT INTO study_guide_collections (source_label, created_at, status, expected_guide_count) "
                "VALUES (?, ?, ?, ?)",
                (source_label, now, status, expected_guide_count)
            )
            self._conn.commit()
            return self.get_study_guide_collection(cur.lastrowid)
        except Exception as e:
            print(f"[WARNING]  Error creating study guide collection: {e}")
            return None

    @_write
    def update_study_guide_collection_status(self, collection_id, status, error=None):
        """Mark a collection 'complete' or 'failed' once its background
        pipeline (api.py's POST /study-guide) finishes or raises. Returns
        True if the collection existed."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute(
                "UPDATE study_guide_collections SET status = ?, error = ? WHERE id = ?",
                (status, error, collection_id)
            )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error updating study guide collection status: {e}")
            return False

    def get_study_guide_collections(self):
        """Return every collection (newest first), each with its member
        guides already attached and ordered by position — 'final' first,
        then 'full', 'merge', and the individual 'chunk' guides."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM study_guide_collections ORDER BY created_at DESC")
            collections = [dict(r) for r in cur.fetchall()]
            for collection in collections:
                cur2 = self._conn.cursor()
                cur2.execute(
                    "SELECT * FROM study_guides WHERE collection_id = ? ORDER BY position ASC",
                    (collection["id"],)
                )
                collection["guides"] = [self._study_guide_row_to_dict(r) for r in cur2.fetchall()]
            return collections
        except Exception as e:
            print(f"[WARNING]  Error listing study guide collections: {e}")
            return []

    def get_study_guide_collection(self, collection_id):
        """Return a single collection with its member guides attached (see
        get_study_guide_collections()), or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM study_guide_collections WHERE id = ?", (collection_id,))
            row = cur.fetchone()
            if row is None:
                return None
            collection = dict(row)
            cur2 = self._conn.cursor()
            cur2.execute(
                "SELECT * FROM study_guides WHERE collection_id = ? ORDER BY position ASC",
                (collection_id,)
            )
            collection["guides"] = [self._study_guide_row_to_dict(r) for r in cur2.fetchall()]
            return collection
        except Exception as e:
            print(f"[WARNING]  Error getting study guide collection: {e}")
            return None

    @_write
    def delete_study_guide_collection(self, collection_id):
        """Delete a collection and every guide in it. Returns True if the collection existed."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute("DELETE FROM study_guides WHERE collection_id = ?", (collection_id,))
            self._conn.execute("DELETE FROM reels_study_guide WHERE collection_id = ?", (collection_id,))
            cur = self._conn.execute("DELETE FROM study_guide_collections WHERE id = ?", (collection_id,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error deleting study guide collection: {e}")
            return False

    # ------------------------------------------------------------------
    # Study guide reel signals — feed serendipid-web's Home recommendation
    # engine as a weaker, separate-from-post_views "I cared enough to
    # synthesize this" signal. See the reels_study_guide CREATE TABLE
    # comment above for why this is keyed to a collection, not a guide.
    # ------------------------------------------------------------------

    @_write
    def record_study_guide_reels(self, collection_id, shortcodes, client_env="prod") -> bool:
        """Insert one reels_study_guide row per shortcode a just-submitted
        generation request was built from (deduped). Called synchronously
        from POST /study-guide, before the background pipeline thread even
        starts — so it reflects what was requested, not what a particular
        final/full/merge/chunk guide happened to include. Sensitive-folder
        posts (core/sensitive.py) are skipped. Best-effort."""
        if not self.is_connected() or not shortcodes:
            return False
        try:
            now = datetime.utcnow().isoformat()
            sensitive = self.get_sensitive_shortcodes()
            rows = [
                (sc, collection_id, now, client_env)
                for sc in dict.fromkeys(shortcodes) if sc not in sensitive
            ]
            self._conn.executemany(
                "INSERT INTO reels_study_guide (shortcode, collection_id, created_at, client_env) VALUES (?, ?, ?, ?)",
                rows,
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error recording study guide reels: {e}")
            return False

    @_write
    def mark_study_guide_collection_opened(self, collection_id) -> bool:
        """Stamp last_opened_at on a collection the moment one of its guides
        is actually opened (POST /study-guide-collections/{id}/opened,
        fired from serendipid-web's /study-guides/[id] page) — a fresh
        'opened' event nudges this collection's reels_study_guide-derived
        recommendation signal back up, the same way rewatching a post does
        for a real view. Returns True if the collection existed."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute(
                "UPDATE study_guide_collections SET last_opened_at = ? WHERE id = ?",
                (datetime.utcnow().isoformat(), collection_id),
            )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error marking study guide collection opened: {e}")
            return False

    def get_study_guide_reel_history(self, since=None, limit=20000):
        """Return [{shortcode, collection_id, created_at, opened_at}],
        newest link first. Only 'prod'-tagged rows, same dev/prod split as
        get_view_history(). opened_at is the owning collection's
        last_opened_at (NULL if none of its guides have been reopened since
        generation)."""
        if not self.is_connected():
            return []
        try:
            query = (
                "SELECT r.shortcode, r.collection_id, r.created_at, c.last_opened_at "
                "FROM reels_study_guide r JOIN study_guide_collections c ON c.id = r.collection_id "
                "WHERE r.client_env = 'prod' "
                f"AND r.shortcode NOT IN ({_sensitive_shortcodes_sql()})"
            )
            params = []
            if since:
                query += " AND r.created_at >= ?"
                params.append(since)
            query += " ORDER BY r.created_at DESC LIMIT ?"
            params.append(limit)
            cur = self._conn.execute(query, params)
            return [
                {"shortcode": s, "collection_id": cid, "created_at": c, "opened_at": o}
                for s, cid, c, o in cur.fetchall()
            ]
        except Exception as e:
            print(f"[WARNING]  Error fetching study guide reel history: {e}")
            return []
