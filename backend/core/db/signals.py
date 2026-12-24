"""
Personalization signals: post views, recommendation impressions, search history and the query-embedding cache.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import json
from datetime import datetime
from core.db.base import _sensitive_shortcodes_sql, _write


class SignalsMixin:
    # ------------------------------------------------------------------
    # Personalization signals — view/search history + embedding cache
    # (backs serendipid-web's Home recommendation engine, src/lib/recommendations.ts)
    # ------------------------------------------------------------------

    @_write
    def log_post_view(self, shortcode, client_env="prod") -> bool:
        """Insert a qualifying-view row. Best-effort — callers (POST
        /post/{shortcode}/view) must not let a failure here surface to the
        user. No existence check against `analyses`: an orphaned row is
        harmless, the web engine drops unmatched shortcodes when hydrating.
        client_env should be 'dev' or 'prod' (api.py normalizes anything else
        to 'prod') — see the client_env migration above post_views' CREATE
        TABLE for why. A sensitive-folder post (core/sensitive.py) is never
        logged — it must never become a recommendation signal."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute(
                "INSERT INTO post_views (shortcode, viewed_at, client_env) "
                f"SELECT ?, ?, ? WHERE ? NOT IN ({_sensitive_shortcodes_sql()})",
                (shortcode, datetime.utcnow().isoformat(), client_env, shortcode),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error logging post view: {e}")
            return False

    def get_view_history(self, since=None, limit=5000):
        """Return [{shortcode, viewed_at}], newest first. Only 'prod'-tagged
        rows — this feeds the recommendation engine exclusively, so dev-build
        testing traffic must never appear here (see the client_env
        migration). Sensitive-folder posts are always left out, including
        views logged before the post landed in that folder."""
        if not self.is_connected():
            return []
        try:
            if since:
                cur = self._conn.execute(
                    "SELECT shortcode, viewed_at FROM post_views "
                    "WHERE viewed_at >= ? AND client_env = 'prod' "
                    f"AND shortcode NOT IN ({_sensitive_shortcodes_sql()}) ORDER BY viewed_at DESC LIMIT ?",
                    (since, limit),
                )
            else:
                cur = self._conn.execute(
                    "SELECT shortcode, viewed_at FROM post_views "
                    "WHERE client_env = 'prod' "
                    f"AND shortcode NOT IN ({_sensitive_shortcodes_sql()}) ORDER BY viewed_at DESC LIMIT ?",
                    (limit,),
                )
            return [{"shortcode": s, "viewed_at": v} for s, v in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error fetching view history: {e}")
            return []

    @_write
    def log_recommendation_impressions(self, shortcodes, client_env="prod", surface="home") -> int:
        """Record that a suggestions feed (`surface`: the 'home' rail or the
        'rediscovery' page) showed these posts. One row per post per UTC day
        per client_env per surface — reloading the page the same day adds
        nothing, so the count means "days shown", not "times rendered".
        Sensitive-folder posts are never recorded. Returns rows inserted."""
        if not self.is_connected():
            return 0
        now = datetime.utcnow().isoformat()
        day = now[:10]
        inserted = 0
        for shortcode in dict.fromkeys(s for s in shortcodes if s):
            cur = self._conn.execute(
                "INSERT INTO recommendation_impressions (shortcode, shown_at, client_env, surface) "
                "SELECT ?, ?, ?, ? WHERE NOT EXISTS ("
                "  SELECT 1 FROM recommendation_impressions "
                "  WHERE shortcode = ? AND client_env = ? AND surface = ? AND substr(shown_at, 1, 10) = ?) "
                f"AND ? NOT IN ({_sensitive_shortcodes_sql()})",
                (shortcode, now, client_env, surface, shortcode, client_env, surface, day, shortcode),
            )
            inserted += cur.rowcount
        self._conn.commit()
        return inserted

    def get_recommendation_impressions(self, since=None, limit=20000):
        """Return [{shortcode, shown_at, surface}], newest first. Only
        'prod'-tagged rows, same reasoning as get_view_history()."""
        if not self.is_connected():
            return []
        cur = self._conn.execute(
            "SELECT shortcode, shown_at, surface FROM recommendation_impressions "
            "WHERE client_env = 'prod' AND shown_at >= ? ORDER BY shown_at DESC LIMIT ?",
            (since or "", limit),
        )
        return [{"shortcode": s, "shown_at": t, "surface": f or "home"} for s, t, f in cur.fetchall()]

    def get_cached_query_embedding(self, query_text):
        """Return a previously-generated embedding for this exact query text
        (normalized: trimmed + lowercased), if one exists in the `embeddings`
        cache — lets GET /search/semantic and the chat RAG pipeline skip a
        redundant embedding-API call when a query repeats (e.g. the /space
        search box re-submitting the same term). Independent of
        search_queries (the usage/recommendation-history table), so clearing
        that table never invalidates this cache. Returns None on no match."""
        if not self.is_connected() or not query_text:
            return None
        try:
            cur = self._conn.execute(
                "SELECT embedding FROM embeddings WHERE text = LOWER(TRIM(?))",
                (query_text,),
            )
            row = cur.fetchone()
            if not row or not row[0]:
                return None
            return json.loads(row[0])
        except Exception as e:
            print(f"[WARNING]  Error fetching cached query embedding: {e}")
            return None

    @_write
    def log_search_query(self, query_text, query_embedding, source="search", client_env="prod") -> bool:
        """Record one search/chat query usage instance. Upserts the embedding
        into the `embeddings` cache (deduped by normalized text) and always
        inserts a fresh search_queries row pointing at it — even when the
        embedding was reused from get_cached_query_embedding — so the event's
        own timestamp is available for recency-weighting. Best-effort — must
        never break the search/chat request it's attached to. client_env
        should be 'dev' or 'prod' (api.py normalizes anything else to 'prod')
        — see the client_env migration above search_queries' CREATE TABLE for
        why."""
        if not self.is_connected():
            return False
        try:
            embedding_id = None
            if query_embedding and query_text:
                key = query_text.strip().lower()
                cur = self._conn.execute("SELECT id FROM embeddings WHERE text = ?", (key,))
                row = cur.fetchone()
                if row:
                    embedding_id = row[0]
                else:
                    cur = self._conn.execute(
                        "INSERT INTO embeddings (text, embedding, created_at) VALUES (?, ?, ?)",
                        (key, json.dumps(query_embedding), datetime.utcnow().isoformat()),
                    )
                    embedding_id = cur.lastrowid
            self._conn.execute(
                "INSERT INTO search_queries (query_text, embedding_id, source, created_at, client_env) "
                "VALUES (?, ?, ?, ?, ?)",
                (query_text, embedding_id, source, datetime.utcnow().isoformat(), client_env),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error logging search query: {e}")
            return False

    def get_search_history(self, since=None, limit=2000):
        """Return [{query_text, query_embedding: [float,...] | None, source, created_at}],
        newest first. Only 'prod'-tagged rows — same reasoning as
        get_view_history above. Embedding is joined in live from the
        `embeddings` cache via embedding_id."""
        if not self.is_connected():
            return []
        try:
            if since:
                cur = self._conn.execute(
                    "SELECT sq.query_text, e.embedding, sq.source, sq.created_at "
                    "FROM search_queries sq LEFT JOIN embeddings e ON e.id = sq.embedding_id "
                    "WHERE sq.created_at >= ? AND sq.client_env = 'prod' ORDER BY sq.created_at DESC LIMIT ?",
                    (since, limit),
                )
            else:
                cur = self._conn.execute(
                    "SELECT sq.query_text, e.embedding, sq.source, sq.created_at "
                    "FROM search_queries sq LEFT JOIN embeddings e ON e.id = sq.embedding_id "
                    "WHERE sq.client_env = 'prod' ORDER BY sq.created_at DESC LIMIT ?",
                    (limit,),
                )
            out = []
            for query_text, emb_json, source, created_at in cur.fetchall():
                try:
                    embedding = json.loads(emb_json) if emb_json else None
                except Exception:
                    embedding = None
                out.append({
                    "query_text": query_text,
                    "query_embedding": embedding,
                    "source": source,
                    "created_at": created_at,
                })
            return out
        except Exception as e:
            print(f"[WARNING]  Error fetching search history: {e}")
            return []
