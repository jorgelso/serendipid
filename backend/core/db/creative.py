"""
The creative_* tables of the Creativity section: which posts belong to it,
what the look step found in them, unfinished jobs, project ideas, spending and
the owner's corrections.

A mixin of core.database.Database; see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up. The work itself lives in core/creative/.
"""

import json
from datetime import datetime, timezone

from core.db.base import _write
from core.db.shelves import _shelvable_sql


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _in_library_sql() -> str:
    """Posts of the section. Hidden posts and sensitive folders stay out,
    also when the backend runs with --show-sensitive."""
    return f"c.in_scope = 1 AND {_shelvable_sql()}"


LOOKS = ("moods", "styles", "themes")

# What search reads of a record: (kind, list in the record, text of an entry).
_STATEMENTS = (
    ("claim", lambda r: r["claims"], lambda e: e["claim"]),
    # Records made before prompt version 5 have no look_and_feel.
    *((kind[:-1], lambda r, kind=kind: r.get("look_and_feel", {}).get(kind, []), lambda e: f"{e['name']}: {e['shown_by']}")
      for kind in LOOKS),
    ("technique", lambda r: r["techniques"], lambda e: f"{e['name']}: {e['evidence']}"),
    ("step", lambda r: r["how_to_make"]["steps"], lambda e: e["step"]),
    ("need", lambda r: r["how_to_make"]["needs"], lambda e: e["item"]),
    ("item", lambda r: r["items"], lambda e: f"{e['name']}: {e['what']}"),
    ("offer", lambda r: r["offers"], lambda e: e["gives"]),
)


def record_statements(record: dict) -> list:
    """[(kind, text, basis, place)] for every statement in a record."""
    rows = [("one_line", record["one_line"], None, {})]
    for kind, entries, text in _STATEMENTS:
        rows += [(kind, text(e), e["basis"], e["where"]) for e in entries(record)]
    return rows


def _idea_posts(idea: dict) -> set:
    """Every post an idea names."""
    return {line["source"] for line in idea["lines"]} - {"NEW", "KNOWN"} | {
        e["post"] for key in ("left_out", "help") for e in idea.get(key, [])}


def _without_hidden(idea: dict, showable: set) -> dict:
    """An idea keeps standing when one of its posts was hidden; the post is only no longer named."""
    return {
        **idea,
        "lines": [{**line, "source": line["source"] if line["source"] in showable | {"NEW", "KNOWN"} else "HIDDEN"}
                  for line in idea["lines"]],
        "added": [sc for sc in idea.get("added", []) if sc in showable],
        **{key: [e for e in idea.get(key, []) if e["post"] in showable] for key in ("left_out", "help")},
    }


class CreativeMixin:
    # ── Which posts belong to the section ──────────────────────────────────

    def get_unscoped_posts(self) -> list:
        """Posts nobody decided about yet. Posts on the Style and
        Recommendations tabs are not asked about."""
        cur = self._conn.execute(
            "SELECT a.shortcode, a.title, a.tags, a.caption, a.summary, a.visual_analysis, a.audio_transcription "
            f"FROM analyses a JOIN post_shelves s ON s.shortcode = a.shortcode WHERE {_shelvable_sql()} "
            "AND s.shelf = 'none' AND a.shortcode NOT IN (SELECT shortcode FROM creative_posts) "
            "ORDER BY a.analyzed_at DESC"
        )
        return [dict(row) for row in cur.fetchall()]

    def get_posts_to_look_at(self) -> list:
        """Posts whose text was not enough to decide."""
        cur = self._conn.execute(
            "SELECT a.shortcode, a.title FROM creative_posts c JOIN analyses a ON a.shortcode = c.shortcode "
            f"WHERE c.in_scope IS NULL AND {_shelvable_sql()} ORDER BY c.created_at"
        )
        return [dict(row) for row in cur.fetchall()]

    def count_undecided_creative(self) -> int:
        """Posts that still need a decision, whichever step they are at. A
        post waiting for its shelf counts once, in count_unsorted_posts()."""
        return len(self.get_posts_to_look_at()) + self._conn.execute(
            f"SELECT COUNT(*) FROM analyses a JOIN post_shelves s ON s.shortcode = a.shortcode WHERE {_shelvable_sql()} "
            "AND s.shelf = 'none' AND a.shortcode NOT IN (SELECT shortcode FROM creative_posts)"
        ).fetchone()[0]

    @_write
    def save_creative_scope(self, answers: dict, decided_by: str, model: str = None) -> None:
        """Store {shortcode: (in_scope, reason)}; in_scope None means "look at
        the frames". A decision of the owner is never overwritten."""
        self._conn.executemany(
            "INSERT INTO creative_posts (shortcode, in_scope, decided_by, reason, model, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(shortcode) DO UPDATE SET in_scope = excluded.in_scope, decided_by = excluded.decided_by, "
            "reason = excluded.reason, model = excluded.model, created_at = excluded.created_at "
            "WHERE creative_posts.decided_by != 'owner' OR excluded.decided_by = 'owner'",
            [(sc, None if yes is None else int(yes), decided_by, reason, model, _now())
             for sc, (yes, reason) in answers.items()],
        )
        self._conn.commit()

    # ── Library ────────────────────────────────────────────────────────────

    def get_creative_library(self) -> list:
        """Every post of the section with a summary of its record (null when
        there is none yet) and the state of its job (null when it has none).
        `looks` holds its moods, styles and themes and `techniques` the shared
        names of its techniques, both without those marked as wrong; `reference` says whether the owner marked it as one."""
        wrong = {tuple(r) for r in self._conn.execute(
            "SELECT shortcode, kind, text FROM creative_feedback WHERE kind IN ('mood', 'style', 'theme')")}
        techniques = {}
        for row in self._named_techniques():
            techniques.setdefault(row["shortcode"], {})[row["technique"]] = True
        cur = self._conn.execute(
            "SELECT c.shortcode, r.role, r.disciplines, r.one_line, j.state AS job, j.error, "
            "json_extract(r.record, '$.look_and_feel') AS looks, "
            "c.shortcode IN (SELECT shortcode FROM creative_references) AS reference "
            "FROM creative_posts c JOIN analyses a ON a.shortcode = c.shortcode "
            "LEFT JOIN creative_records r ON r.shortcode = c.shortcode "
            "LEFT JOIN creative_jobs j ON j.shortcode = c.shortcode "
            f"WHERE {_in_library_sql()} ORDER BY c.shortcode"
        )
        posts = []
        for row in cur.fetchall():
            looks = json.loads(row["looks"] or "{}")
            posts.append({
                **dict(row), "disciplines": json.loads(row["disciplines"] or "[]"), "reference": bool(row["reference"]),
                "looks": {kind: [e["name"] for e in looks.get(kind, [])
                                 if (row["shortcode"], kind[:-1], f"{e['name']}: {e['shown_by']}") not in wrong]
                          for kind in LOOKS},
                "techniques": list(techniques.get(row["shortcode"], ())),
            })
        return posts

    def get_creative_post(self, shortcode: str):
        """Everything the page of one post shows, or None if the post is
        hidden, sensitive or unknown."""
        row = self._conn.execute(
            "SELECT a.shortcode, c.in_scope, c.decided_by, j.state AS job, j.error, r.record, r.model, "
            "r.prompt_version, r.usd, r.created_at, m.measured, "
            "a.shortcode IN (SELECT shortcode FROM creative_references) AS reference "
            "FROM analyses a LEFT JOIN creative_posts c ON c.shortcode = a.shortcode "
            "LEFT JOIN creative_records r ON r.shortcode = a.shortcode "
            "LEFT JOIN creative_jobs j ON j.shortcode = a.shortcode "
            "LEFT JOIN creative_measures m ON m.shortcode = a.shortcode "
            f"WHERE a.shortcode = ? AND {_shelvable_sql()}", (shortcode,)
        ).fetchone()
        if not row:
            return None
        post = dict(row)
        post["record"] = json.loads(post["record"]) if post["record"] else None
        post["measured"] = json.loads(post["measured"]) if post["measured"] else None
        post["reference"] = bool(post["reference"])
        post["in_scope"] = None if post["in_scope"] is None else bool(post["in_scope"])
        post["wrong"] = [dict(r) for r in self._conn.execute(
            "SELECT kind, text FROM creative_feedback WHERE shortcode = ?", (shortcode,))]
        return post

    def showable_posts(self, shortcodes) -> set:
        """Those that exist and are neither hidden nor in a sensitive folder."""
        cur = self._conn.execute(
            f"SELECT a.shortcode FROM analyses a WHERE {_shelvable_sql()} AND a.shortcode IN (SELECT value FROM json_each(?))",
            (json.dumps(sorted(shortcodes)),))
        return {r[0] for r in cur.fetchall()}

    def get_look_input(self, shortcode: str):
        """The columns look.build_packet() reads, or None if the post may not be sent."""
        row = self._conn.execute(
            "SELECT a.shortcode, a.username, a.caption, a.audio_transcription, a.music, a.post_date "
            "FROM analyses a JOIN creative_posts c ON c.shortcode = a.shortcode "
            f"WHERE a.shortcode = ? AND {_in_library_sql()}", (shortcode,)
        ).fetchone()
        return dict(row) if row else None

    @_write
    def save_creative_measures(self, shortcode: str, extractor_version: int, measured: dict) -> None:
        self._conn.execute(
            "INSERT OR REPLACE INTO creative_measures (shortcode, extractor_version, measured, created_at) "
            "VALUES (?, ?, ?, ?)", (shortcode, extractor_version, json.dumps(measured), _now()))
        self._conn.commit()

    def get_creative_measures(self, shortcode: str):
        row = self._conn.execute("SELECT measured FROM creative_measures WHERE shortcode = ?", (shortcode,)).fetchone()
        return json.loads(row[0]) if row else None

    @_write
    def save_creative_record(self, record: dict, model: str, usd: float = None) -> None:
        """Store a record with its statements, replacing the post's old one,
        and end its job. All or nothing."""
        sc = record["shortcode"]
        self._conn.execute(
            "INSERT OR REPLACE INTO creative_records (shortcode, role, disciplines, one_line, record, model, "
            "prompt_version, extractor_version, usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, "
            "(SELECT extractor_version FROM creative_measures WHERE shortcode = ?), ?, ?)",
            (sc, record["role"], json.dumps(record["disciplines"]), record["one_line"],
             json.dumps(record, ensure_ascii=False), model, record["prompt_version"], sc, usd, _now()))
        self._conn.execute("DELETE FROM creative_statements WHERE shortcode = ?", (sc,))
        self._conn.executemany(
            "INSERT INTO creative_statements (shortcode, kind, text, basis, place) VALUES (?, ?, ?, ?, ?)",
            [(sc, kind, text, basis, json.dumps(place, ensure_ascii=False))
             for kind, text, basis, place in record_statements(record)])
        self._conn.execute("DELETE FROM creative_jobs WHERE shortcode = ?", (sc,))
        self._conn.commit()

    @_write
    def set_statement_wrong(self, shortcode: str, kind: str, text: str, wrong: bool) -> bool:
        """Mark or unmark one statement. False if the post has no such statement."""
        if not self._conn.execute("SELECT 1 FROM creative_statements WHERE shortcode = ? AND kind = ? AND text = ?",
                                  (shortcode, kind, text)).fetchone():
            return False
        if wrong:
            self._conn.execute("INSERT OR IGNORE INTO creative_feedback VALUES (?, ?, ?, ?)",
                               (shortcode, kind, text, _now()))
        else:
            self._conn.execute("DELETE FROM creative_feedback WHERE shortcode = ? AND kind = ? AND text = ?",
                               (shortcode, kind, text))
        self._conn.commit()
        return True

    @_write
    def set_creative_reference(self, shortcode: str, reference: bool) -> None:
        """Only for a choice of the owner. A reference belongs in the Library,
        so marking a post that is not in it adds it."""
        if reference:
            self._conn.execute("INSERT OR IGNORE INTO creative_references VALUES (?, ?)", (shortcode, _now()))
            if not self._conn.execute("SELECT 1 FROM creative_posts WHERE shortcode = ? AND in_scope = 1",
                                      (shortcode,)).fetchone():
                self.save_creative_scope({shortcode: (True, None)}, "owner")
        else:
            self._conn.execute("DELETE FROM creative_references WHERE shortcode = ?", (shortcode,))
        self._conn.commit()

    # ── Search ─────────────────────────────────────────────────────────────

    def match_statements(self, fts_query: str, limit: int = 200) -> list:
        """Statement ids for an FTS5 query, best first."""
        return [r[0] for r in self._conn.execute(
            "SELECT rowid FROM creative_statements_fts WHERE creative_statements_fts MATCH ? ORDER BY rank LIMIT ?",
            (fts_query, limit))]

    def get_searchable_statements(self, ids: list) -> dict:
        """{id: statement} without those of posts outside the library and those marked as wrong."""
        found = {}
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            for r in self._conn.execute(
                "SELECT s.id, s.shortcode, s.kind, s.text, s.basis, s.place FROM creative_statements s "
                "JOIN creative_posts c ON c.shortcode = s.shortcode JOIN analyses a ON a.shortcode = s.shortcode "
                f"WHERE s.id IN ({', '.join('?' * len(part))}) AND {_in_library_sql()} AND NOT EXISTS "
                "(SELECT 1 FROM creative_feedback f WHERE f.shortcode = s.shortcode AND f.kind = s.kind AND f.text = s.text)",
                part):
                found[r["id"]] = {**dict(r), "place": json.loads(r["place"] or "{}")}
        return found

    def get_unindexed_statements(self, limit: int) -> list:
        """Statements without an embedding, of posts that may be sent out."""
        return [tuple(r) for r in self._conn.execute(
            "SELECT s.id, s.text FROM creative_statements s JOIN creative_posts c ON c.shortcode = s.shortcode "
            f"JOIN analyses a ON a.shortcode = s.shortcode WHERE s.embedding IS NULL AND {_in_library_sql()} LIMIT ?",
            (limit,))]

    @_write
    def save_statement_embeddings(self, rows: list) -> None:
        """[(id, float32 bytes)]"""
        self._conn.executemany("UPDATE creative_statements SET embedding = ? WHERE id = ?", [(b, i) for i, b in rows])
        self._conn.commit()

    def statement_index_version(self) -> tuple:
        return tuple(self._conn.execute(
            "SELECT COUNT(*), COALESCE(MAX(id), 0) FROM creative_statements WHERE embedding IS NOT NULL").fetchone())

    def get_statement_embeddings(self) -> list:
        return [tuple(r) for r in self._conn.execute(
            "SELECT id, embedding FROM creative_statements WHERE embedding IS NOT NULL ORDER BY id")]

    # ── Shared names of techniques ─────────────────────────────────────────

    def _named_techniques(self, columns: str = "s.shortcode, s.technique, s.teaches") -> list:
        """Technique statements of the library that have a shared name and were not marked as wrong."""
        return self._conn.execute(
            f"SELECT {columns} FROM creative_statements s JOIN creative_posts c ON c.shortcode = s.shortcode "
            f"JOIN analyses a ON a.shortcode = s.shortcode WHERE s.kind = 'technique' AND s.technique != '' "
            f"AND {_in_library_sql()} AND NOT EXISTS (SELECT 1 FROM creative_feedback f "
            "WHERE f.shortcode = s.shortcode AND f.kind = s.kind AND f.text = s.text) ORDER BY s.id").fetchall()

    def get_named_techniques(self) -> list:
        """[{shortcode, text, technique, teaches, embedding}]"""
        return [dict(r) for r in self._named_techniques("s.shortcode, s.text, s.technique, s.teaches, s.embedding")]

    def count_techniques(self) -> dict:
        """{shared name: (posts with it, posts that teach it)}"""
        posts, taught = {}, {}
        for r in self._named_techniques():
            posts.setdefault(r["technique"], set()).add(r["shortcode"])
            if r["teaches"]:
                taught.setdefault(r["technique"], set()).add(r["shortcode"])
        return {name: (len(found), len(taught.get(name, ()))) for name, found in posts.items()}

    def get_technique_examples(self) -> list:
        """[(shared name or '', embedding)] of the statements a reader named."""
        return [tuple(r) for r in self._conn.execute(
            "SELECT technique, embedding FROM creative_statements "
            "WHERE technique_by = 'reader' AND embedding IS NOT NULL ORDER BY id")]

    def get_unnamed_techniques(self) -> list:
        """[{id, shortcode, role, embedding}] of technique statements nobody named yet."""
        return [dict(r) for r in self._conn.execute(
            "SELECT s.id, s.shortcode, r.role, s.embedding FROM creative_statements s "
            "JOIN creative_records r ON r.shortcode = s.shortcode "
            "WHERE s.kind = 'technique' AND s.technique IS NULL AND s.embedding IS NOT NULL ORDER BY s.id")]

    def get_embeddings_of(self, shortcode: str, kind: str) -> list:
        """The vectors of one post's statements of one kind."""
        return [r[0] for r in self._conn.execute(
            "SELECT embedding FROM creative_statements WHERE shortcode = ? AND kind = ? AND embedding IS NOT NULL",
            (shortcode, kind))]

    @_write
    def save_technique_names(self, rows: list, by: str) -> None:
        """[(statement id, shared name or '', whether the post teaches it)]. `by` is 'reader' or 'app';
        the app never replaces a name a reader gave."""
        self._conn.executemany(
            "UPDATE creative_statements SET technique = ?, teaches = ?, technique_by = ? "
            "WHERE id = ? AND kind = 'technique' AND (? = 'reader' OR technique_by IS NOT 'reader')",
            [(name, int(teaches), by, i, by) for i, name, teaches in rows])
        self._conn.commit()

    def get_technique_meanings(self) -> dict:
        """{shared name: (what it means, embedding)}"""
        return {r["name"]: (r["what"], r["embedding"]) for r in self._conn.execute("SELECT * FROM creative_techniques")}

    @_write
    def save_technique_meanings(self, rows: list) -> None:
        """[(shared name, what it means, float32 bytes)]"""
        self._conn.executemany("INSERT OR REPLACE INTO creative_techniques VALUES (?, ?, ?)", rows)
        self._conn.commit()

    # ── Jobs ───────────────────────────────────────────────────────────────

    @_write
    def queue_creative(self, shortcodes: list = None, again: bool = False) -> int:
        """Queue posts of the library: those given, or every one without a
        record. A failed job starts over; a running one is left alone. Posts
        with a record are queued only with `again`. Returns how many were queued."""
        rows = self._conn.execute(
            "SELECT c.shortcode FROM creative_posts c JOIN analyses a ON a.shortcode = c.shortcode "
            "LEFT JOIN creative_records r ON r.shortcode = c.shortcode "
            "LEFT JOIN creative_jobs j ON j.shortcode = c.shortcode "
            f"WHERE {_in_library_sql()} AND (j.state IS NULL OR j.state = 'failed') "
            f"{'' if again else 'AND r.shortcode IS NULL '}ORDER BY a.date_saved DESC, a.analyzed_at DESC").fetchall()
        wanted = None if shortcodes is None else set(shortcodes)
        chosen = [r[0] for r in rows if wanted is None or r[0] in wanted]
        self._conn.executemany(
            "INSERT OR REPLACE INTO creative_jobs (shortcode, state, created_at) VALUES (?, 'waiting', ?)",
            [(sc, _now()) for sc in chosen])
        self._conn.commit()
        return len(chosen)

    @_write
    def cancel_waiting_creative(self) -> int:
        """Drop the jobs that were not sent yet. What was sent is paid for and finishes."""
        n = self._conn.execute("DELETE FROM creative_jobs WHERE state = 'waiting'").rowcount
        self._conn.commit()
        return n

    @_write
    def drop_creative_job(self, shortcode: str) -> None:
        self._conn.execute("DELETE FROM creative_jobs WHERE shortcode = ? AND state IN ('waiting', 'failed')", (shortcode,))
        self._conn.commit()

    def get_creative_jobs(self, *states) -> list:
        """Jobs in one of these states, in the order they were queued."""
        return [dict(r) for r in self._conn.execute(
            f"SELECT * FROM creative_jobs WHERE state IN ({', '.join('?' * len(states))}) ORDER BY created_at, rowid",
            states)]

    @_write
    def mark_creative_sending(self, reserved: dict) -> list:
        """{shortcode: most it can cost} is about to be sent. Returns those
        still waiting: a job cancelled in the meantime is left out."""
        now, marked = _now(), []
        for sc, usd in reserved.items():
            if self._conn.execute("UPDATE creative_jobs SET state = 'sending', sending_at = ?, reserved_usd = ? "
                                  "WHERE shortcode = ? AND state = 'waiting'", (now, usd, sc)).rowcount:
                marked.append(sc)
        self._conn.commit()
        return marked

    @_write
    def mark_creative_sent(self, shortcodes: list, batch_id: str) -> None:
        self._conn.executemany("UPDATE creative_jobs SET state = 'sent', batch_id = ? WHERE shortcode = ?",
                               [(batch_id, sc) for sc in shortcodes])
        self._conn.commit()

    @_write
    def return_creative_jobs(self, shortcodes: list) -> None:
        """Back to waiting: nothing was sent, so it does not count as a try."""
        self._conn.executemany("UPDATE creative_jobs SET state = 'waiting', batch_id = NULL, reserved_usd = 0, "
                               "sending_at = NULL WHERE shortcode = ?", [(sc,) for sc in shortcodes])
        self._conn.commit()

    @_write
    def fail_creative_job(self, shortcode: str, error: str, tries: int = 1) -> None:
        """Count a failed try; after `tries` of them the job stays failed and shows its reason."""
        self._conn.execute(
            "UPDATE creative_jobs SET tries = tries + 1, state = CASE WHEN tries + 1 >= ? THEN 'failed' ELSE 'waiting' END, "
            "error = ?, batch_id = NULL, reserved_usd = 0, sending_at = NULL WHERE shortcode = ?",
            (tries, error[:500], shortcode))
        self._conn.commit()

    # ── Project ideas ──────────────────────────────────────────────────────

    @_write
    def start_creative_round(self, request: dict, model: str, prompt_version: int) -> int:
        cur = self._conn.execute(
            "INSERT INTO creative_rounds (state, request, model, prompt_version, created_at) VALUES ('working', ?, ?, ?, ?)",
            (json.dumps(request, ensure_ascii=False), model, prompt_version, _now()))
        self._conn.commit()
        return cur.lastrowid

    @_write
    def reserve_creative(self, table: str, row_id: int, usd: float, limit: float) -> bool:
        """Set aside the most the next call can cost, on a row of creative_rounds or
        creative_research. False if that would pass the monthly limit."""
        self._conn.execute(f"UPDATE {table} SET reserved_usd = 0 WHERE id = ?", (row_id,))
        fits = self.creative_spent_usd() + self.creative_reserved_usd() + usd <= limit
        if fits:
            self._conn.execute(f"UPDATE {table} SET reserved_usd = ? WHERE id = ?", (usd, row_id))
        self._conn.commit()
        return fits

    @_write
    def pay_creative(self, table: str, row_id: int, what: str, model: str, usd: float, usage: dict, shortcode: str = None) -> None:
        """The answer came: what it cost takes the place of what was set aside for it."""
        self.log_creative_spend(what, model, usd, usage, shortcode)
        self._conn.execute(f"UPDATE {table} SET reserved_usd = 0 WHERE id = ?", (row_id,))
        if table == "creative_research":
            self._conn.execute("UPDATE creative_research SET usd = usd + ? WHERE id = ?", (usd, row_id))
        self._conn.commit()

    def _count_lost(self, table: str, row_id: int = None) -> None:
        """A request without an answer may be on the bill, so the most it can cost counts as spent. Without an id: all of them."""
        self._conn.execute(f"INSERT INTO creative_spend (created_at, what, model, usd) SELECT ?, 'lost', model, reserved_usd FROM {table} "
                           "WHERE state = 'working' AND reserved_usd > 0 AND (id = ? OR ? IS NULL)", (_now(), row_id, row_id))

    @_write
    def finish_creative_round(self, round_id: int, ideas: list = None, error: str = None, lost: bool = False) -> None:
        if lost:
            self._count_lost("creative_rounds", round_id)
        self._conn.execute(
            "UPDATE creative_rounds SET state = ?, ideas = ?, error = ?, reserved_usd = 0 WHERE id = ?",
            ("failed" if ideas is None else "done", None if ideas is None else json.dumps(ideas, ensure_ascii=False),
             error and error[:500], round_id))
        self._conn.commit()

    @_write
    def end_interrupted_creative_rounds(self) -> None:
        """At startup: nothing works on these any more."""
        self._count_lost("creative_rounds")
        self._conn.execute("UPDATE creative_rounds SET state = 'failed', reserved_usd = 0, "
                           "error = 'The backend was restarted before the ideas were finished.' WHERE state = 'working'")
        self._conn.commit()

    def _rounds(self, where: str = "", args: tuple = ()) -> list:
        rounds = [{**dict(r), "request": json.loads(r["request"]), "ideas": json.loads(r["ideas"] or "[]")}
                  for r in self._conn.execute(
                      "SELECT id, state, request, ideas, error, model, created_at FROM creative_rounds "
                      f"{where} ORDER BY id DESC", args)]
        saved = {(r[0], r[1]): r[2] for r in self._conn.execute(
            "SELECT round_id, position, id FROM creative_projects WHERE round_id IS NOT NULL")}
        named = {p["shortcode"] for r in rounds for p in r["request"]["posts"]}
        showable = self.showable_posts(named.union(*(_idea_posts(i) for r in rounds for i in r["ideas"])))
        for r in rounds:
            r["request"]["posts"] = [p for p in r["request"]["posts"] if p["shortcode"] in showable]
            if change := r["request"].get("change"):
                change["title"] = change.pop("idea")["title"]
            r["ideas"] = [{**_without_hidden(idea, showable), "project_id": saved.get((r["id"], n))}
                          for n, idea in enumerate(r["ideas"])]
        return rounds

    def get_creative_rounds(self) -> list:
        """Every request for ideas with its answer, newest first."""
        return self._rounds()

    def get_creative_round(self, round_id: int):
        return next(iter(self._rounds("WHERE id = ?", (round_id,))), None)

    def _done_ideas(self) -> list:
        """[(chosen posts, idea)] of finished rounds, newest round first."""
        return [({p["shortcode"] for p in json.loads(r["request"])["posts"]}, idea) for r in self._conn.execute(
            "SELECT request, ideas FROM creative_rounds WHERE state = 'done' ORDER BY id DESC") for idea in json.loads(r["ideas"])]

    def creative_ideas_shown(self, shortcodes: list, limit: int = 12) -> list:
        """Ideas written earlier from at least one of these posts, newest first, as "title: idea"."""
        wanted = set(shortcodes)
        return [f"{idea['title']}: {idea['idea']}" for chosen, idea in self._done_ideas() if chosen & wanted][:limit]

    def creative_posts_added_lately(self, ideas: int = 30) -> set:
        """Posts the app itself brought into the newest ideas."""
        return {sc for _, idea in self._done_ideas()[:ideas] for sc in idea["added"]}

    def creative_ideas_usd(self) -> float:
        """What one round of ideas costs on average, or None when there are too few."""
        row = self._conn.execute(
            "SELECT SUM(usd), (SELECT COUNT(*) FROM creative_rounds WHERE state = 'done') FROM creative_spend "
            "WHERE what = 'ideas'").fetchone()
        return row[0] / row[1] if row[1] >= 5 and row[0] else None

    # ── Projects ───────────────────────────────────────────────────────────

    @_write
    def save_creative_project(self, round_id: int, position: int):
        """Keep an idea of a round. Returns the project's id, the same one when it was kept before; None if there is no such idea."""
        kept = self._conn.execute("SELECT id FROM creative_projects WHERE round_id = ? AND position = ?",
                                  (round_id, position)).fetchone()
        if kept:
            return kept[0]
        row = self._conn.execute("SELECT ideas FROM creative_rounds WHERE id = ? AND state = 'done'", (round_id,)).fetchone()
        ideas = json.loads(row[0]) if row else []
        if not 0 <= position < len(ideas):
            return None
        return self._add_project(ideas[position], "app", round_id=round_id, position=position)

    @_write
    def _add_project(self, idea: dict, source: str, status: str = "idea", title: str = None, notes: str = "",
                     board_id: str = None, round_id: int = None, position: int = None, created_at: str = None,
                     updated_at: str = None) -> int:
        cur = self._conn.execute(
            "INSERT INTO creative_projects (title, status, source, idea, notes, board_id, round_id, position, created_at, "
            "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (title or idea["title"], status, source, json.dumps(idea, ensure_ascii=False), notes, board_id, round_id,
             position, created_at or _now(), updated_at or created_at or _now()))
        self._conn.commit()
        return cur.lastrowid

    def get_creative_projects(self, project_id: int = None) -> list:
        """All projects, last changed first, or the one with this id."""
        projects = [{**dict(r), "idea": json.loads(r["idea"])} for r in self._conn.execute(
            "SELECT id, title, status, source, idea, notes, board_id, round_id, created_at, updated_at FROM creative_projects "
            f"{'' if project_id is None else 'WHERE id = ? '}ORDER BY updated_at DESC, id DESC",
            () if project_id is None else (project_id,))]
        showable = self.showable_posts(set().union(*(_idea_posts(p["idea"]) for p in projects)))
        return [{**p, "idea": _without_hidden(p["idea"], showable)} for p in projects]

    @_write
    def update_creative_project(self, project_id: int, **changes) -> bool:
        """`changes`: title, status, notes, board_id."""
        columns = ", ".join(f"{column} = ?" for column in changes)
        n = self._conn.execute(f"UPDATE creative_projects SET {columns}, updated_at = ? WHERE id = ?",
                               (*changes.values(), _now(), project_id)).rowcount
        self._conn.commit()
        return n > 0

    @_write
    def delete_creative_project(self, project_id: int) -> bool:
        self._conn.execute("DELETE FROM creative_sources WHERE research_id IN (SELECT id FROM creative_research WHERE project_id = ?)", (project_id,))
        self._conn.execute("DELETE FROM creative_research WHERE project_id = ?", (project_id,))
        n = self._conn.execute("DELETE FROM creative_projects WHERE id = ?", (project_id,)).rowcount
        self._conn.commit()
        return n > 0

    # ── Web research ───────────────────────────────────────────────────────

    @_write
    def start_creative_research(self, shortcode: str, project_id: int, question: str, model: str, prompt_version: int) -> int:
        cur = self._conn.execute(
            "INSERT INTO creative_research (shortcode, project_id, question, state, source, model, prompt_version, created_at) "
            "VALUES (?, ?, ?, 'working', 'app', ?, ?, ?)", (shortcode, project_id, question, model, prompt_version, _now()))
        self._conn.commit()
        return cur.lastrowid

    @_write
    def save_creative_research(self, research_id: int, answer: dict, pages: list) -> None:
        """The answer before its second check, with the pages it quotes: [{url, title, text}]."""
        self._conn.execute("UPDATE creative_research SET answer = ? WHERE id = ?", (json.dumps(answer, ensure_ascii=False), research_id))
        self._conn.executemany("INSERT OR REPLACE INTO creative_sources VALUES (?, ?, ?, ?)",
                               [(research_id, p["url"], p["title"], p["text"]) for p in pages])
        self._conn.commit()

    @_write
    def finish_creative_research(self, research_id: int, answer: dict) -> None:
        self._conn.execute("UPDATE creative_research SET state = 'done', answer = ?, error = NULL, reserved_usd = 0 WHERE id = ?",
                           (json.dumps(answer, ensure_ascii=False), research_id))
        self._conn.commit()

    @_write
    def fail_creative_research(self, research_id: int = None, error: str = "The backend was restarted before this was finished.",
                               lost: bool = False) -> None:
        """An answer that only lacks its second check is kept. Without an id: everything that was being worked on, at startup."""
        if lost or research_id is None:
            self._count_lost("creative_research", research_id)
        self._conn.execute("UPDATE creative_research SET state = CASE WHEN answer IS NULL THEN 'failed' ELSE 'unchecked' END, "
                           "error = ?, reserved_usd = 0 WHERE state = 'working' AND (id = ? OR ? IS NULL)",
                           (error[:500], research_id, research_id))
        self._conn.commit()

    @_write
    def resume_creative_research(self, research_id: int) -> bool:
        n = self._conn.execute("UPDATE creative_research SET state = 'working', error = NULL WHERE id = ? AND state = 'unchecked'",
                               (research_id,)).rowcount
        self._conn.commit()
        return n > 0

    def get_creative_research(self, shortcode: str = None, project_id: int = None) -> list:
        """What was researched for a post or a project, newest first. An unchecked answer is not given out."""
        return [{**dict(r), "answer": json.loads(r["answer"]) if r["state"] == "done" else None} for r in self._conn.execute(
            "SELECT id, question, state, source, answer, error, model, usd, created_at FROM creative_research "
            "WHERE shortcode IS ? AND project_id IS ? ORDER BY id DESC", (shortcode, project_id))]

    def get_creative_research_input(self, research_id: int) -> dict:
        row = self._conn.execute("SELECT shortcode, project_id, question, answer FROM creative_research WHERE id = ?",
                                 (research_id,)).fetchone()
        return {"answer": json.loads(row["answer"]), "request": {k: row[k] for k in ("shortcode", "project_id", "question")},
                "pages": [dict(r) for r in self._conn.execute(
                    "SELECT url, title, text FROM creative_sources WHERE research_id = ?", (research_id,))]}

    @_write
    def delete_creative_research(self, research_id: int) -> bool:
        """Not while it is being worked on: that would lose what is being paid for."""
        n = self._conn.execute("DELETE FROM creative_research WHERE id = ? AND state != 'working'", (research_id,)).rowcount
        if n:
            self._conn.execute("DELETE FROM creative_sources WHERE research_id = ?", (research_id,))
        self._conn.commit()
        return n > 0

    def creative_research_usd(self) -> float:
        """What one piece of research costs on average, or None when there are too few."""
        row = self._conn.execute("SELECT AVG(usd), COUNT(*) FROM creative_research WHERE source = 'app' AND state = 'done'").fetchone()
        return row[0] if row[1] >= 3 else None

    # ── Taste and weekly finds ─────────────────────────────────────────────

    def get_creative_liked(self, boards: bool = True) -> dict:
        """{shortcode: 3, 2 or 1}, see core/creative/taste.py."""
        likes = {}
        if boards:
            likes = {r[0]: 1 for r in self._conn.execute(
                "SELECT j.value FROM boards b, json_each(b.post_ids) j WHERE b.id != :auto "
                "UNION SELECT j.value FROM board_subcollections s, json_each(s.post_ids) j WHERE s.board_id != :auto",
                {"auto": self.TRUSTED_AUTHORS_BOARD_ID})}  # that board fills itself
        likes |= {sc: 2 for r in self._conn.execute(
            "SELECT posts FROM creative_claims WHERE answer IS 'yes' OR (source != 'app' AND answer IS NOT 'no') "
            "UNION ALL SELECT posts FROM creative_finds WHERE answer = 'kept'") for sc in json.loads(r[0])}
        # Only posts the owner chose; what the app added to an idea says nothing.
        for (idea,) in self._conn.execute("SELECT idea FROM creative_projects WHERE source = 'app'"):
            idea = json.loads(idea)
            likes |= {line["source"]: 2 for line in idea["lines"] if line["source"] not in idea.get("added", [])}
        likes |= {r[0]: 2 for r in self._conn.execute("SELECT shortcode FROM analyses WHERE enjoyment_rating = 'liked'")}
        likes |= {r[0]: 3 for r in self._conn.execute(
            "SELECT shortcode FROM creative_references UNION SELECT shortcode FROM analyses WHERE enjoyment_rating = 'loved'")}
        showable = self.showable_posts(likes)
        return {sc: level for sc, level in likes.items() if sc in showable}

    def get_creative_disliked(self) -> set:
        """Posts in a find the owner dismissed. The app has no other way to say no to a post."""
        return {r[0] for r in self._conn.execute(
            "SELECT j.value FROM creative_finds f, json_each(f.posts) j WHERE f.answer = 'dismissed'")}

    def get_creative_claims(self) -> list:
        """What the owner answered or wrote about their taste, and what was taken from their notes; newest first."""
        claims = [{**dict(r), "posts": json.loads(r["posts"])} for r in self._conn.execute(
            "SELECT id, text, name, source, answer, posts FROM creative_claims ORDER BY id DESC")]
        showable = self.showable_posts({sc for c in claims for sc in c["posts"]})
        return [{**c, "posts": [sc for sc in c["posts"] if sc in showable]} for c in claims]

    @_write
    def save_creative_claim(self, text: str = None, name: str = None, source: str = "owner", answer: str = None, posts=()) -> int:
        """A claim of the owner's own words, or the answer to one the app counted (`name`)."""
        self._conn.execute("INSERT INTO creative_claims (text, name, source, answer, posts, created_at) VALUES (?, ?, ?, ?, ?, ?) "
                           "ON CONFLICT (name) DO UPDATE SET answer = excluded.answer",
                           (text, name, source, answer, json.dumps(list(posts)), _now()))
        self._conn.commit()
        return self._conn.execute("SELECT id FROM creative_claims WHERE name IS ? AND text IS ? ORDER BY id DESC", (name, text)).fetchone()[0]

    @_write
    def update_creative_claim(self, claim_id: int, **changes) -> bool:
        """`changes`: text, answer."""
        columns = ", ".join(f"{column} = ?" for column in changes)
        n = self._conn.execute(f"UPDATE creative_claims SET {columns} WHERE id = ?", (*changes.values(), claim_id)).rowcount
        self._conn.commit()
        return n > 0

    @_write
    def delete_creative_claim(self, claim_id: int) -> bool:
        n = self._conn.execute("DELETE FROM creative_claims WHERE id = ?", (claim_id,)).rowcount
        self._conn.commit()
        return n > 0

    def get_saved_dates(self) -> dict:
        return {r[0]: r[1] for r in self._conn.execute(
            "SELECT a.shortcode, a.date_saved FROM analyses a JOIN creative_posts c ON c.shortcode = a.shortcode "
            "WHERE a.date_saved IS NOT NULL AND a.date_saved != ''")}

    def get_opened_posts(self) -> set:
        return {r[0] for r in self._conn.execute("SELECT DISTINCT shortcode FROM post_views")}

    def get_creative_finds(self) -> list:
        """Everything "Found for you" showed, newest first. A find with a post that was hidden since is only remembered."""
        finds = [{**dict(r), "posts": json.loads(r["posts"]), "facts": json.loads(r["facts"])} for r in self._conn.execute(
            "SELECT id, kind, key, technique, posts, facts, answer, created_at FROM creative_finds ORDER BY id DESC")]
        showable = self.showable_posts({sc for f in finds for sc in f["posts"]})
        return [{**f, "visible": set(f["posts"]) <= showable} for f in finds]

    @_write
    def add_creative_finds(self, finds: list, created_at: str) -> None:
        self._conn.executemany(
            "INSERT OR IGNORE INTO creative_finds (kind, key, technique, posts, facts, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            [(f["kind"], f["key"], f["technique"], json.dumps(f["posts"]), json.dumps(f["facts"]), created_at) for f in finds])
        self._conn.commit()

    @_write
    def answer_creative_find(self, find_id: int, answer: str = None) -> bool:
        n = self._conn.execute("UPDATE creative_finds SET answer = ? WHERE id = ?", (answer, find_id)).rowcount
        self._conn.commit()
        return n > 0

    def creative_mixed_ideas(self) -> dict:
        """How often the owner kept the idea that brings in a post of the app's choice, when they had
        picked a single one: {"rounds": finished rounds, "kept": rounds where it was kept}."""
        rounds = [r["id"] for r in self._conn.execute("SELECT id, request, ideas FROM creative_rounds WHERE state = 'done'")
                  if len(json.loads(r["request"])["posts"]) == 1 and not json.loads(r["request"]).get("change")
                  and any(idea.get("added") for idea in json.loads(r["ideas"]))]
        kept = {r["round_id"] for r in self._conn.execute("SELECT round_id, idea FROM creative_projects WHERE round_id IS NOT NULL")
                if json.loads(r["idea"]).get("added")}
        return {"rounds": len(rounds), "kept": len(kept & set(rounds))}

    # ── Spending ───────────────────────────────────────────────────────────

    @_write
    def log_creative_spend(self, what: str, model: str, usd: float, usage: dict = None, shortcode: str = None,
                           batch_id: str = None) -> None:
        self._conn.execute(
            "INSERT INTO creative_spend (created_at, what, shortcode, model, batch_id, usage, usd) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (_now(), what, shortcode, model, batch_id, json.dumps(usage) if usage else None, usd))
        self._conn.commit()

    def creative_spent_usd(self) -> float:
        """Spent in this calendar month (UTC)."""
        return self._conn.execute("SELECT COALESCE(SUM(usd), 0) FROM creative_spend WHERE substr(created_at, 1, 7) = ?",
                                  (_now()[:7],)).fetchone()[0]

    def creative_reserved_usd(self) -> float:
        """The most that requests in flight can still cost."""
        return self._conn.execute(
            "SELECT (SELECT COALESCE(SUM(reserved_usd), 0) FROM creative_jobs WHERE state IN ('sending', 'sent')) "
            "+ (SELECT COALESCE(SUM(reserved_usd), 0) FROM creative_rounds WHERE state = 'working') "
            "+ (SELECT COALESCE(SUM(reserved_usd), 0) FROM creative_research WHERE state = 'working')").fetchone()[0]

    def creative_look_usd(self) -> float:
        """What one look costs on average, from the last 50 of them, or None when there are too few."""
        row = self._conn.execute("SELECT AVG(usd), COUNT(*) FROM (SELECT usd FROM creative_spend WHERE what = 'look' "
                                 "ORDER BY id DESC LIMIT 50)").fetchone()
        return row[0] if row[1] >= 5 else None

    def get_creative_spend(self) -> list:
        """[{month, what, model, calls, usd}], newest month first."""
        return [dict(r) for r in self._conn.execute(
            "SELECT substr(created_at, 1, 7) AS month, what, model, COUNT(*) AS calls, SUM(usd) AS usd "
            "FROM creative_spend GROUP BY 1, 2, 3 ORDER BY 1 DESC, 5 DESC")]

    def creative_batch_ids(self) -> set:
        return {r[0] for r in self._conn.execute(
            "SELECT batch_id FROM creative_spend WHERE batch_id IS NOT NULL "
            "UNION SELECT batch_id FROM creative_jobs WHERE batch_id IS NOT NULL")}

    # ── Backup ─────────────────────────────────────────────────────────────

    def export_creative_choices(self) -> dict:
        """What the owner decided, for /export. Everything else can be made again.
        Hidden and sensitive posts are not in an export, so nothing here names them."""
        choices = self._creative_choices()
        named = {e["shortcode"] for key in ("scope", "wrong") for e in choices[key]} | set(choices["references"])
        named |= {sc for key in ("claims", "finds") for e in choices[key] for sc in e["posts"]}
        showable = self.showable_posts(named.union(*(_idea_posts(p["idea"]) for p in choices["projects"])))
        return {
            **{key: [e for e in choices[key] if e["shortcode"] in showable] for key in ("scope", "wrong")},
            "references": [sc for sc in choices["references"] if sc in showable],
            "projects": [{**p, "idea": _without_hidden(p["idea"], showable)} for p in choices["projects"]],
            "claims": [{**c, "posts": [sc for sc in c["posts"] if sc in showable]} for c in choices["claims"]],
            "finds": [f for f in choices["finds"] if set(f["posts"]) <= showable],
        }

    def _creative_choices(self) -> dict:
        return {
            "scope": [dict(r) for r in self._conn.execute(
                "SELECT shortcode, in_scope FROM creative_posts WHERE decided_by = 'owner' ORDER BY shortcode")],
            "wrong": [dict(r) for r in self._conn.execute(
                "SELECT shortcode, kind, text FROM creative_feedback ORDER BY shortcode, created_at")],
            "references": [r[0] for r in self._conn.execute(
                "SELECT shortcode FROM creative_references ORDER BY shortcode")],
            "projects": [{**dict(r), "idea": json.loads(r["idea"])} for r in self._conn.execute(
                "SELECT title, status, source, idea, notes, board_id, created_at, updated_at FROM creative_projects ORDER BY id")],
            "claims": [{**dict(r), "posts": json.loads(r["posts"])} for r in self._conn.execute(
                "SELECT text, name, source, answer, posts FROM creative_claims ORDER BY id")],
            "finds": [{**dict(r), "posts": json.loads(r["posts"]), "facts": json.loads(r["facts"])} for r in self._conn.execute(
                "SELECT kind, key, technique, posts, facts, answer, created_at FROM creative_finds ORDER BY id")],
        }

    @_write
    def import_creative_choices(self, choices: dict) -> None:
        self.save_creative_scope({e["shortcode"]: (e["in_scope"], None) for e in choices.get("scope", [])}, "owner")
        self._conn.executemany("INSERT OR IGNORE INTO creative_feedback VALUES (?, ?, ?, ?)",
                               [(e["shortcode"], e["kind"], e["text"], _now()) for e in choices.get("wrong", [])])
        self._conn.executemany("INSERT OR IGNORE INTO creative_references VALUES (?, ?)",
                               [(shortcode, _now()) for shortcode in choices.get("references", [])])
        for project in choices.get("projects", []):
            # The moment it was made tells a project apart from the others.
            if not self._conn.execute("SELECT 1 FROM creative_projects WHERE created_at = ?", (project["created_at"],)).fetchone():
                self._add_project(**project)
        for claim in choices.get("claims", []):
            # What is here now is newer than the backup.
            if not self._conn.execute("SELECT 1 FROM creative_claims WHERE name IS ? AND text IS ?", (claim["name"], claim["text"])).fetchone():
                self.save_creative_claim(**claim)
        for find in choices.get("finds", []):
            self.add_creative_finds([find], find["created_at"])
            self._conn.execute("UPDATE creative_finds SET answer = COALESCE(answer, ?) WHERE kind = ? AND key = ?",
                               (find["answer"], find["kind"], find["key"]))
        self._conn.commit()
