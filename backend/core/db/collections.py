"""
Collections (Instagram folders) and boards/sub-collections (hand-made).

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import json
from datetime import datetime
from core.sensitive import is_excluded_folder
from core.db.base import _write


class CollectionsMixin:
    def get_all_collections(self) -> list:
        """Return all collections for export."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM collections ORDER BY created_at DESC")
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting collections for export: {e}")
            return []

    # ------------------------------------------------------------------
    # Collections
    # ------------------------------------------------------------------

    def _collection_row_to_dict(self, row):
        if row is None:
            return None
        d = dict(row)
        try:
            d['post_ids'] = json.loads(d.get('post_ids') or '[]')
        except Exception:
            d['post_ids'] = []
        return d

    def get_collections(self):
        """Return all collections ordered by created_at."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM collections ORDER BY created_at ASC")
            return [self._collection_row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting collections: {e}")
            return []

    def get_collection(self, collection_id):
        """Return a single collection by id."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM collections WHERE id = ?", (collection_id,))
            return self._collection_row_to_dict(cur.fetchone())
        except Exception as e:
            print(f"[WARNING]  Error getting collection: {e}")
            return None

    @_write
    def upsert_collection(self, collection_id, name, icon, post_ids, created_at=None, updated_at=None):
        """Insert or fully replace a collection. Returns the saved dict, or
        None for an Instagram folder that's never stored (core/sensitive.py's
        EXCLUDED_IMPORT_FOLDERS)."""
        if not self.is_connected() or is_excluded_folder(name):
            return None
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute("""
                INSERT INTO collections (id, name, icon, post_ids, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name       = excluded.name,
                    icon       = excluded.icon,
                    post_ids   = excluded.post_ids,
                    updated_at = excluded.updated_at
            """, (
                collection_id, name, icon,
                json.dumps(post_ids if isinstance(post_ids, list) else []),
                created_at or now, updated_at or now
            ))
            self._conn.commit()
            return self.get_collection(collection_id)
        except Exception as e:
            print(f"[WARNING]  Error upserting collection: {e}")
            return None

    @_write
    def update_collection_posts(self, collection_id, post_ids):
        """Replace the post_ids list for a collection."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.execute(
                "UPDATE collections SET post_ids = ?, updated_at = ? WHERE id = ?",
                (json.dumps(post_ids), now, collection_id)
            )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error updating collection posts: {e}")
            return False

    @_write
    def delete_collection(self, collection_id):
        """Delete a collection. Returns True if deleted."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute("DELETE FROM collections WHERE id = ?", (collection_id,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error deleting collection: {e}")
            return False

    # ------------------------------------------------------------------
    # Boards — user-curated collections (see the schema comment above the
    # `boards`/`board_subcollections` tables for how this differs from the
    # Instagram-import-driven `collections` above).
    # ------------------------------------------------------------------

    # Instagram usernames whose posts get auto-added to the "Trusted Authors"
    # board the moment they're saved/re-saved — the one exception to "the
    # import scripts never read or write these tables" (see Boards vs
    # collections in backend/CLAUDE.md). Applied from save_analysis() below,
    # which every pipeline writes through, so this is the one place it needs
    # to live. The list is trusted_authors in config/user_config.json
    # (core/app_config.py) — separate from trusted_creators (importance-score
    # floor), different purpose.
    TRUSTED_AUTHORS_BOARD_ID = "trusted_authors"
    TRUSTED_AUTHORS_BOARD_NAME = "Trusted Authors"
    TRUSTED_AUTHORS_BOARD_ICON = "⭐"

    def _sync_trusted_authors_board(self, username, shortcode):
        """If `username` is a trusted author, make sure `shortcode` is on the
        Trusted Authors board — creating the board itself on first use.
        No-op for every other username. Best-effort: never raises, since
        this runs as a side effect of save_analysis() and must not turn a
        successful analysis save into a failure."""
        if not username:
            return
        try:
            from core import app_config

            if username.strip().casefold() not in app_config.trusted_authors():
                return
            if self.get_board(self.TRUSTED_AUTHORS_BOARD_ID) is None:
                self.create_board(
                    self.TRUSTED_AUTHORS_BOARD_ID,
                    self.TRUSTED_AUTHORS_BOARD_NAME,
                    self.TRUSTED_AUTHORS_BOARD_ICON,
                )
            self.add_post_to_board(self.TRUSTED_AUTHORS_BOARD_ID, shortcode)
        except Exception as e:
            print(f"[WARNING]  Error syncing trusted authors board: {e}")

    def _board_row_to_dict(self, row, subcollections=None):
        if row is None:
            return None
        d = dict(row)
        try:
            d['post_ids'] = json.loads(d.get('post_ids') or '[]')
        except Exception:
            d['post_ids'] = []
        d['subcollections'] = subcollections if subcollections is not None else []
        return d

    def _subcollection_row_to_dict(self, row):
        if row is None:
            return None
        d = dict(row)
        try:
            d['post_ids'] = json.loads(d.get('post_ids') or '[]')
        except Exception:
            d['post_ids'] = []
        return d

    def get_board_subcollections(self, board_id):
        """Return every subcollection belonging to one board, oldest first."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT * FROM board_subcollections WHERE board_id = ? ORDER BY created_at ASC",
                (board_id,)
            )
            return [self._subcollection_row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting board subcollections: {e}")
            return []

    def get_boards(self):
        """Return all boards ordered by created_at, each with its subcollections attached."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM boards ORDER BY created_at ASC")
            rows = cur.fetchall()
            return [self._board_row_to_dict(r, self.get_board_subcollections(r['id'])) for r in rows]
        except Exception as e:
            print(f"[WARNING]  Error getting boards: {e}")
            return []

    def get_board(self, board_id):
        """Return a single board (with its subcollections attached) by id, or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM boards WHERE id = ?", (board_id,))
            row = cur.fetchone()
            if row is None:
                return None
            return self._board_row_to_dict(row, self.get_board_subcollections(board_id))
        except Exception as e:
            print(f"[WARNING]  Error getting board: {e}")
            return None

    @_write
    def create_board(self, board_id, name, icon):
        """Insert a new, empty board. Returns the saved dict."""
        if not self.is_connected():
            return None
        try:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO boards (id, name, icon, post_ids, created_at, updated_at) VALUES (?, ?, ?, '[]', ?, ?)",
                (board_id, name, icon, now, now)
            )
            self._conn.commit()
            return self.get_board(board_id)
        except Exception as e:
            print(f"[WARNING]  Error creating board: {e}")
            return None

    @_write
    def rename_board(self, board_id, name=None, icon=None):
        """Update a board's name/icon (whichever is provided). Returns the saved dict."""
        if not self.is_connected():
            return None
        try:
            existing = self.get_board(board_id)
            if existing is None:
                return None
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE boards SET name = ?, icon = ?, updated_at = ? WHERE id = ?",
                (
                    name if name is not None else existing['name'],
                    icon if icon is not None else existing['icon'],
                    now, board_id
                )
            )
            self._conn.commit()
            return self.get_board(board_id)
        except Exception as e:
            print(f"[WARNING]  Error renaming board: {e}")
            return None

    @_write
    def delete_board(self, board_id):
        """Delete a board and every subcollection nested under it. Returns True if the board existed."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute("DELETE FROM boards WHERE id = ?", (board_id,))
            deleted = cur.rowcount > 0
            self._conn.execute("DELETE FROM board_subcollections WHERE board_id = ?", (board_id,))
            self._conn.commit()
            return deleted
        except Exception as e:
            print(f"[WARNING]  Error deleting board: {e}")
            return False

    @_write
    def add_post_to_board(self, board_id, shortcode):
        """Add one post to a board's direct post_ids (no-op if already present). Returns the saved dict, or None if the board doesn't exist."""
        if not self.is_connected():
            return None
        try:
            board = self.get_board(board_id)
            if board is None:
                return None
            post_ids = board['post_ids']
            if shortcode not in post_ids:
                post_ids.append(shortcode)
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE boards SET post_ids = ?, updated_at = ? WHERE id = ?",
                (json.dumps(post_ids), now, board_id)
            )
            self._conn.commit()
            return self.get_board(board_id)
        except Exception as e:
            print(f"[WARNING]  Error adding post to board: {e}")
            return None

    @_write
    def remove_post_from_board(self, board_id, shortcode):
        """Remove one post from a board's direct post_ids. Returns the saved dict, or None if the board doesn't exist."""
        if not self.is_connected():
            return None
        try:
            board = self.get_board(board_id)
            if board is None:
                return None
            post_ids = [s for s in board['post_ids'] if s != shortcode]
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE boards SET post_ids = ?, updated_at = ? WHERE id = ?",
                (json.dumps(post_ids), now, board_id)
            )
            self._conn.commit()
            return self.get_board(board_id)
        except Exception as e:
            print(f"[WARNING]  Error removing post from board: {e}")
            return None

    def get_board_subcollection(self, sub_id):
        """Return a single subcollection by id, or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM board_subcollections WHERE id = ?", (sub_id,))
            return self._subcollection_row_to_dict(cur.fetchone())
        except Exception as e:
            print(f"[WARNING]  Error getting board subcollection: {e}")
            return None

    @_write
    def create_board_subcollection(self, sub_id, board_id, name, icon):
        """Insert a new, empty subcollection under a board. Returns the saved dict, or None if the board doesn't exist."""
        if not self.is_connected():
            return None
        try:
            if self.get_board(board_id) is None:
                return None
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO board_subcollections (id, board_id, name, icon, post_ids, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, '[]', ?, ?)",
                (sub_id, board_id, name, icon, now, now)
            )
            self._conn.commit()
            return self.get_board_subcollection(sub_id)
        except Exception as e:
            print(f"[WARNING]  Error creating board subcollection: {e}")
            return None

    @_write
    def rename_board_subcollection(self, sub_id, name=None, icon=None):
        """Update a subcollection's name/icon (whichever is provided). Returns the saved dict."""
        if not self.is_connected():
            return None
        try:
            existing = self.get_board_subcollection(sub_id)
            if existing is None:
                return None
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE board_subcollections SET name = ?, icon = ?, updated_at = ? WHERE id = ?",
                (
                    name if name is not None else existing['name'],
                    icon if icon is not None else existing['icon'],
                    now, sub_id
                )
            )
            self._conn.commit()
            return self.get_board_subcollection(sub_id)
        except Exception as e:
            print(f"[WARNING]  Error renaming board subcollection: {e}")
            return None

    @_write
    def delete_board_subcollection(self, sub_id):
        """Delete a single subcollection (its parent board and sibling subcollections are untouched)."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute("DELETE FROM board_subcollections WHERE id = ?", (sub_id,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error deleting board subcollection: {e}")
            return False

    @_write
    def add_post_to_subcollection(self, sub_id, shortcode):
        """Add one post to a subcollection's post_ids (no-op if already present)."""
        if not self.is_connected():
            return None
        try:
            sub = self.get_board_subcollection(sub_id)
            if sub is None:
                return None
            post_ids = sub['post_ids']
            if shortcode not in post_ids:
                post_ids.append(shortcode)
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE board_subcollections SET post_ids = ?, updated_at = ? WHERE id = ?",
                (json.dumps(post_ids), now, sub_id)
            )
            self._conn.commit()
            return self.get_board_subcollection(sub_id)
        except Exception as e:
            print(f"[WARNING]  Error adding post to board subcollection: {e}")
            return None

    @_write
    def remove_post_from_subcollection(self, sub_id, shortcode):
        """Remove one post from a subcollection's post_ids."""
        if not self.is_connected():
            return None
        try:
            sub = self.get_board_subcollection(sub_id)
            if sub is None:
                return None
            post_ids = [s for s in sub['post_ids'] if s != shortcode]
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "UPDATE board_subcollections SET post_ids = ?, updated_at = ? WHERE id = ?",
                (json.dumps(post_ids), now, sub_id)
            )
            self._conn.commit()
            return self.get_board_subcollection(sub_id)
        except Exception as e:
            print(f"[WARNING]  Error removing post from board subcollection: {e}")
            return None
