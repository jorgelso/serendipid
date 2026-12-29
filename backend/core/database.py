#!/usr/bin/env python3
"""
SQLite Database Manager for Serendipid
Handles caching and retrieval of Instagram analysis results
Self-hosted, zero-config, file-based database

The class is assembled here from one mixin per concern (core/db/*.py); this
module owns only the connection itself and the get_db() singleton. Import
from here — `from core.database import get_db` — never from core.db
directly.
"""

import sqlite3
import threading
# Re-exported: other modules import these from core.database.
from core.db.base import (  # noqa: F401
    CURRENT_ANALYSIS_VERSION,
    DB_PATH,
    PRE_V9_TRANSCRIPT_PROMPT_CAP,
    _write,
)
from core.db.schema import SchemaMixin
from core.db.analyses import AnalysesMixin
from core.db.eloquence import EloquenceMixin
from core.db.signals import SignalsMixin
from core.db.queue import QueueMixin
from core.db.jobs import JobsMixin
from core.db.collections import CollectionsMixin
from core.db.chat import ChatMixin
from core.db.study_guides import StudyGuidesMixin
from core.db.shelves import ShelvesMixin
from core.db.creative import CreativeMixin


class Database(
    SchemaMixin,
    AnalysesMixin,
    EloquenceMixin,
    SignalsMixin,
    QueueMixin,
    JobsMixin,
    CollectionsMixin,
    ChatMixin,
    StudyGuidesMixin,
    ShelvesMixin,
    CreativeMixin,
):
    """SQLite database manager with caching functionality"""

    def __init__(self):
        self.db_path = DB_PATH
        self._conn = None
        # One lock for every write on the shared connection.
        # check_same_thread=False lets several threads use the connection
        # (the event loop, to_thread workers, queue_worker, the batch-check
        # threads), but it does nothing to keep one thread's commit() from
        # landing between another thread's execute() and its own commit() —
        # which either raises "cannot commit - no transaction is active" or
        # commits half of someone else's multi-statement change.
        #
        # Every method that writes is wrapped in @_write (above the class),
        # which holds this lock for the whole method and rolls back whatever
        # the method left uncommitted. Re-entrant because writers call other
        # writers (save_analysis → _sync_trusted_authors_board), and because
        # code outside this class (core/followers.py, api.py's reset) takes
        # it directly around its own statements.
        self._write_lock = threading.RLock()
        self._write_depth = 0
        self._connect()

    def _connect(self):
        try:
            # cached_statements=0: with the cache on, two threads running the
            # same SQL share one prepared statement and take each other's rows,
            # so a SELECT now and then came back empty or raised.
            self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False, cached_statements=0)
            self._conn.row_factory = sqlite3.Row
            # WAL mode for better concurrent read performance
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            # main.py subprocesses, the scripts and the API each hold their
            # own connection to this file. Wait for another process's write
            # to finish instead of failing with "database is locked"
            # (stated explicitly rather than relying on the driver default).
            self._conn.execute("PRAGMA busy_timeout=15000")
            self._create_tables()
            print(f"[OK] Connected to SQLite database: {self.db_path}")
        except Exception as e:
            print(f"[WARNING] SQLite connection failed: {e}")
            self._conn = None
    
    # ------------------------------------------------------------------
    # Connection
    # ------------------------------------------------------------------

    def is_connected(self):
        return self._conn is not None

    def close(self):
        if self._conn:
            self._conn.close()
            self._conn = None


# ------------------------------------------------------------------
# Singleton accessor
# ------------------------------------------------------------------

_db_instance = None


def get_db():
    """Get or create the shared Database instance."""
    global _db_instance
    if _db_instance is None:
        _db_instance = Database()
    return _db_instance
