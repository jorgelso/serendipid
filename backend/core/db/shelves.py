"""
The post_shelves table: which saved posts belong on the Creativity section's Style and Recommendations tabs.

A mixin of core.database.Database; see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up. The sorting itself lives in core/creative/shelves.py.
"""

from datetime import datetime
from core.db.base import _sensitive_shortcodes_sql, _write


def _shelvable_sql() -> str:
    """Posts that may be sent to the model and shown on a shelf. Stricter
    than _visible_sql(): sensitive-folder posts stay out even when the
    backend runs with --show-sensitive."""
    return (
        "(a.is_hidden IS NULL OR a.is_hidden = 0) "
        f"AND a.shortcode NOT IN ({_sensitive_shortcodes_sql()})"
    )


class ShelvesMixin:
    def get_unsorted_posts(self, limit=None) -> list:
        """Posts with no post_shelves row yet, newest first, with the fields
        the sorting prompt reads."""
        cur = self._conn.execute(
            "SELECT a.shortcode, a.title, a.summary, a.tags, a.category, a.caption FROM analyses a "
            f"WHERE {_shelvable_sql()} "
            "AND a.shortcode NOT IN (SELECT shortcode FROM post_shelves) "
            "ORDER BY a.analyzed_at DESC LIMIT ?",
            (-1 if limit is None else limit,),
        )
        return [dict(row) for row in cur.fetchall()]

    def count_unsorted_posts(self) -> int:
        return self._conn.execute(
            f"SELECT COUNT(*) FROM analyses a WHERE {_shelvable_sql()} "
            "AND a.shortcode NOT IN (SELECT shortcode FROM post_shelves)"
        ).fetchone()[0]

    def get_shelved_posts(self) -> list:
        """[{shortcode, shelf, kind, medium}] for every post on a shelf
        (posts sorted as 'none' are left out)."""
        cur = self._conn.execute(
            "SELECT s.shortcode, s.shelf, s.kind, s.medium FROM post_shelves s "
            "JOIN analyses a ON a.shortcode = s.shortcode "
            f"WHERE s.shelf != 'none' AND {_shelvable_sql()} ORDER BY s.shortcode"
        )
        return [dict(row) for row in cur.fetchall()]

    @_write
    def save_shelves(self, answers: dict, model: str) -> None:
        """Store {shortcode: {shelf, kind, medium}} from the model. A row the
        owner set by hand (source 'manual') is never overwritten."""
        now = datetime.utcnow().isoformat()
        self._conn.executemany(
            "INSERT INTO post_shelves (shortcode, shelf, kind, medium, source, model, created_at) "
            "VALUES (?, ?, ?, ?, 'ai', ?, ?) "
            "ON CONFLICT(shortcode) DO UPDATE SET shelf = excluded.shelf, kind = excluded.kind, "
            "medium = excluded.medium, source = excluded.source, model = excluded.model, "
            "created_at = excluded.created_at WHERE post_shelves.source != 'manual'",
            [(sc, a["shelf"], a["kind"], a["medium"], model, now) for sc, a in answers.items()],
        )
        self._conn.commit()
