"""
RAG chat threads and messages.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import json
import uuid
from datetime import datetime
from core.db.base import _write


class ChatMixin:
    # ------------------------------------------------------------------
    # RAG chatbot — chat_threads / chat_messages
    # ------------------------------------------------------------------

    def _chat_message_row_to_dict(self, row):
        if row is None:
            return None
        d = dict(row)
        try:
            d['sources'] = json.loads(d.get('sources') or '[]')
        except Exception:
            d['sources'] = []
        return d

    @_write
    def create_chat_thread(self, title=None):
        """Create a new chat thread. Returns the saved dict, or None on failure."""
        if not self.is_connected():
            return None
        try:
            thread_id = uuid.uuid4().hex
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO chat_threads (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (thread_id, title, now, now)
            )
            self._conn.commit()
            return self.get_chat_thread(thread_id)
        except Exception as e:
            print(f"[WARNING]  Error creating chat thread: {e}")
            return None

    def list_chat_threads(self):
        """Return all chat threads, most-recently-updated first."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM chat_threads ORDER BY updated_at DESC")
            return [dict(row) for row in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error listing chat threads: {e}")
            return []

    def get_chat_thread(self, thread_id):
        """Return a single chat thread by id, or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM chat_threads WHERE id = ?", (thread_id,))
            row = cur.fetchone()
            return dict(row) if row else None
        except Exception as e:
            print(f"[WARNING]  Error getting chat thread: {e}")
            return None

    @_write
    def touch_chat_thread(self, thread_id, title=None):
        """Update a thread's updated_at (and title, if given and not already set)."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            if title:
                cur = self._conn.execute(
                    "UPDATE chat_threads SET updated_at = ?, title = COALESCE(title, ?) WHERE id = ?",
                    (now, title, thread_id)
                )
            else:
                cur = self._conn.execute(
                    "UPDATE chat_threads SET updated_at = ? WHERE id = ?",
                    (now, thread_id)
                )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error touching chat thread: {e}")
            return False

    @_write
    def delete_chat_thread(self, thread_id):
        """Delete a thread and its messages. Returns True if the thread existed."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute("DELETE FROM chat_messages WHERE thread_id = ?", (thread_id,))
            cur = self._conn.execute("DELETE FROM chat_threads WHERE id = ?", (thread_id,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error deleting chat thread: {e}")
            return False

    def get_chat_messages(self, thread_id):
        """Return all messages for a thread, oldest first."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC",
                (thread_id,)
            )
            return [self._chat_message_row_to_dict(row) for row in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting chat messages: {e}")
            return []

    @_write
    def add_chat_message(self, thread_id, role, content, sources=None):
        """Append a message to a thread. Returns the saved dict, or None on failure."""
        if not self.is_connected():
            return None
        try:
            message_id = uuid.uuid4().hex
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO chat_messages (id, thread_id, role, content, sources, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (message_id, thread_id, role, content, json.dumps(sources or []), now)
            )
            self._conn.commit()
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM chat_messages WHERE id = ?", (message_id,))
            return self._chat_message_row_to_dict(cur.fetchone())
        except Exception as e:
            print(f"[WARNING]  Error adding chat message: {e}")
            return None
