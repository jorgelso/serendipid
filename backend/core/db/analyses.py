"""
The `analyses` table: saving, reading, listing, searching, embeddings, and post management (delete/restore/update).

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import hashlib
import json
from datetime import datetime
from core.sensitive import show_sensitive
from core.thumbnail_store import externalize_thumbnail
from core.db.base import CURRENT_ANALYSIS_VERSION, EMBEDDING_SQL, _is_sensitive_column, _sensitive_names_sql, _sensitive_shortcodes_sql, _write


class AnalysesMixin:
    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    # Columns safe to send to the mobile app (excludes heavy analysis blobs)
    LIGHT_COLUMNS = (
        "shortcode, url, username, content_type, analyzed_at, updated_at, "
        "post_date, likes, thumbnail, title, summary, tags, music, category, "
        "language, is_hidden, analysis_version, media_files, importance, "
        "importance_source, ai_importance, importance_model, "
        "enjoyment_rating, perceived_importance_rating, rated_at, caption, date_saved, "
        "visual_failed, "
        + _is_sensitive_column()
    )

    def _visible_sql(self):
        """WHERE-clause fragment for "posts a client may see": not
        soft-deleted, and — unless the backend was started with
        --show-sensitive — not in a sensitive Instagram folder (see
        core/sensitive.py). Every client-facing read path filters on this."""
        clause = "(is_hidden IS NULL OR is_hidden = 0)"
        if not show_sensitive():
            clause += f" AND shortcode NOT IN ({_sensitive_shortcodes_sql()})"
        return f"({clause})"

    def get_sensitive_shortcodes(self) -> set:
        """Shortcodes in a sensitive Instagram folder, regardless of
        --show-sensitive — for the recommendation-signal exclusions, which
        apply even when those posts are being shown."""
        if not self.is_connected():
            return set()
        try:
            return {r[0] for r in self._conn.execute(_sensitive_shortcodes_sql()).fetchall()}
        except Exception as e:
            print(f"[WARNING]  Error fetching sensitive shortcodes: {e}")
            return set()

    def is_post_visible(self, shortcode) -> bool:
        """Single-post form of _visible_sql() for API routes that look one
        post up by shortcode (check_cache() itself stays unfiltered — main.py
        and the rescan pipeline rely on it seeing every row)."""
        if not self.is_connected():
            return False
        try:
            return self._conn.execute(
                f"SELECT 1 FROM analyses WHERE shortcode = ? AND {self._visible_sql()}", (shortcode,)
            ).fetchone() is not None
        except Exception as e:
            print(f"[WARNING]  Error checking post visibility: {e}")
            return False

    def _row_to_dict(self, row):
        if row is None:
            return None
        d = dict(row)
        if d.get('tags'):
            try:
                d['tags'] = json.loads(d['tags'])
            except Exception:
                d['tags'] = []
        else:
            d['tags'] = []
        if d.get('source_hashtags'):
            try:
                d['source_hashtags'] = json.loads(d['source_hashtags'])
            except Exception:
                d['source_hashtags'] = []
        else:
            d['source_hashtags'] = []
        if d.get('category'):
            try:
                parsed_cat = json.loads(d['category'])
                d['category'] = parsed_cat if isinstance(parsed_cat, list) else [str(parsed_cat)]
            except Exception:
                # Legacy rows: category was stored as a plain string before
                # multi-category support — treat it as a single-item list.
                d['category'] = [d['category']]
        else:
            d['category'] = []
        if d.get('language'):
            try:
                parsed_lang = json.loads(d['language'])
                d['language'] = parsed_lang if isinstance(parsed_lang, list) else [str(parsed_lang)]
            except Exception:
                d['language'] = [d['language']]
        else:
            d['language'] = []
        if d.get('media_files'):
            try:
                parsed_media = json.loads(d['media_files'])
                d['media_files'] = parsed_media if isinstance(parsed_media, list) else [str(parsed_media)]
            except Exception:
                d['media_files'] = []
        else:
            d['media_files'] = []
        _sc = d.get('shortcode', '')
        d['media_urls'] = [f"/media/{_sc}/{f}" for f in d['media_files']] if _sc else []
        d['analysis_version'] = d.get('analysis_version') or 0
        d['needs_review'] = d['analysis_version'] < CURRENT_ANALYSIS_VERSION
        d['should_revisit'] = bool(d.get('should_revisit'))
        return d

    # ------------------------------------------------------------------
    # Cache / Analyses
    # ------------------------------------------------------------------

    def check_cache(self, shortcode):
        """Return cached analysis dict or None."""
        if not self.is_connected():
            return None
        try:
            cur = self._conn.cursor()
            cur.execute("SELECT * FROM analyses WHERE shortcode = ?", (shortcode,))
            return self._row_to_dict(cur.fetchone())
        except Exception as e:
            print(f"[WARNING]  Cache lookup error: {e}")
            return None

    @_write
    def save_analysis(self, shortcode, url, username, title, summary, tags, music, category,
                      visual_analysis="", audio_transcription="", text_analysis="",
                      likes=0, post_date=None, content_type="instagram", thumbnail="",
                      source_hashtags=None, embedding=None, analysis_version=None,
                      language=None, media_files=None, importance=None,
                      model_used=None, transcription_backend=None, caption=None,
                      date_saved=None, importance_reason=None, analyzers_current=False,
                      visual_failed=None, importance_model=None):
        """Insert or update an analysis record. Returns True on success.

        analyzers_current: pass True when the visual/audio analyzer output
        in this call is fresh as of now (a first analysis, a forced
        re-analysis, or a rescan whose redo steps all succeeded) — stamps
        analyzers_current_at, which core/rescan_plan.py reads to decide
        whether those steps need redoing. Left False, an existing stamp is
        kept.

        visual_failed: True when the vision step failed for at least one of
        the post's video/image files in this call (the post is saved anyway,
        flagged), False when it ran and succeeded for all of them (clears
        the flag), None when vision didn't run in this call (flag kept).

        source_hashtags: original hashtags from the source platform (e.g. an
        Instagram export), stored separately from the AI-generated 'tags'
        column. Accepts a list or a pre-joined string.

        embedding: list of floats (OpenAI text-embedding-3-small output) or
        None if embedding generation wasn't available/failed for this post.

        analysis_version: defaults to CURRENT_ANALYSIS_VERSION — pass this
        default when the pipeline just produced this result. Bulk-import /
        restore callers should pass through the original stamped version (or
        0 if unknown) instead, so restoring an old backup doesn't silently
        mark posts as reviewed under the current pipeline.

        language: content language(s), e.g. ["german"] — see core/languages.py.
        Same list-or-comma-string acceptance as category.

        media_files: filenames now sitting under media/<shortcode>/ (from
        core.media_store.relocate_to_media_store), e.g. ["video.mp4",
        "audio.mp3", "thumbnail.jpg"]. Empty/None for posts with no locally
        downloaded media (YouTube, web pages).

        importance: 1-5 rating of lasting/reusable value (see
        core/importance.py), or None if unscored/unparseable — left NULL
        rather than guessed, same reasoning as language.

        importance_reason: the model's justification for the importance
        score above, or None if unscored/unparseable. Same protect-from-
        blanking treatment as importance itself (see the ON CONFLICT clause
        below) — a rescan that skips re-scoring must not wipe a prior
        justification.

        importance_model: id of the model that gave `importance`. A post whose
        score was set by hand keeps that score: a new model score then only
        updates ai_importance, importance_model and importance_reason.

        model_used: AI Model Router key that generated this post's summary
        (e.g. "openai_gpt41"), or None/"" if not tracked for this call site.

        transcription_backend: which Whisper backend produced
        audio_transcription ("Groq Whisper API" / "Local Whisper (base)"),
        or None/"" if there was no audio track.

        caption: the raw Instagram post caption as scraped by instaloader
        (see instagram/instagram_downloader.py), stored verbatim — distinct
        from the AI-generated `summary`. None/"" for non-Instagram content
        or posts with no caption.

        date_saved: the real date this post was saved to Instagram (NOT its
        publish date, which is `post_date` above) — looked up by
        scripts/import_saved_instagram.py from saved_posts.json and passed
        through /analyze same as caption/hashtags. None for posts saved
        individually (not via that import flow) or not found in the
        lookup file. Never coerced to a fake value — see the date_saved
        migration comment in _create_tables for the full story.
        """
        if not self.is_connected():
            print("[WARNING] Database not connected. Analysis not saved.")
            return False
        try:
            print(f"📝 Saving to database with shortcode: {shortcode}")
            now = datetime.utcnow().isoformat()
            tags_json = json.dumps(tags if isinstance(tags, list) else tags.split())
            source_hashtags_json = json.dumps(
                source_hashtags if isinstance(source_hashtags, list)
                else (source_hashtags.split() if source_hashtags else [])
            )
            embedding_json = json.dumps(embedding) if embedding else ""
            version = CURRENT_ANALYSIS_VERSION if analysis_version is None else analysis_version

            # category: a post can belong to more than one. Accept a list
            # (current pipeline) or a comma-separated/plain string (legacy
            # callers, bulk import) and store as a JSON array either way.
            if isinstance(category, list):
                category_list = [c.strip() for c in category if c and str(c).strip()]
            elif category:
                category_list = [c.strip() for c in str(category).split(',') if c.strip()]
            else:
                category_list = []
            category_json = json.dumps(category_list)

            # language: same shape as category — accept a list or a
            # comma-separated/plain string, store as a JSON array.
            if isinstance(language, list):
                language_list = [l.strip() for l in language if l and str(l).strip()]
            elif language:
                language_list = [l.strip() for l in str(language).split(',') if l.strip()]
            else:
                language_list = []
            language_json = json.dumps(language_list)

            # media_files: filenames relocated under media/<shortcode>/. Same
            # list-or-comma-string acceptance; empty/absent on this call
            # doesn't wipe out media a previous save already recorded (same
            # protective pattern as embedding below) — a metadata-only re-save
            # shouldn't look like the media disappeared.
            if isinstance(media_files, list):
                media_files_list = [m.strip() for m in media_files if m and str(m).strip()]
            elif media_files:
                media_files_list = [m.strip() for m in str(media_files).split(',') if m.strip()]
            else:
                media_files_list = []
            media_files_json = json.dumps(media_files_list)

            _vf = None if visual_failed is None else (1 if visual_failed else 0)
            # The image goes to static/thumbnails/, the row keeps its path.
            thumbnail = externalize_thumbnail(shortcode, thumbnail or "")

            with self._write_lock:
                self._conn.execute("""
                    INSERT INTO analyses
                        (shortcode, url, username, content_type, analyzed_at, updated_at, post_date, likes,
                         thumbnail, title, summary, tags, music, category,
                         visual_analysis, audio_transcription, text_analysis, source_hashtags, embedding,
                         analysis_version, language, media_files, importance, model_used, transcription_backend,
                         caption, date_saved, importance_reason, analyzers_current_at, visual_failed,
                         ai_importance, importance_source, importance_model)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?, ?, ?)
                    ON CONFLICT(shortcode) DO UPDATE SET
                        url                   = excluded.url,
                        username              = excluded.username,
                        content_type          = excluded.content_type,
                        updated_at            = excluded.updated_at,
                        post_date             = excluded.post_date,
                        likes                 = excluded.likes,
                        thumbnail             = excluded.thumbnail,
                        title                 = excluded.title,
                        summary               = excluded.summary,
                        tags                  = excluded.tags,
                        music                 = excluded.music,
                        category              = excluded.category,
                        visual_analysis       = CASE WHEN excluded.visual_analysis != '' THEN excluded.visual_analysis ELSE analyses.visual_analysis END,
                        audio_transcription   = CASE WHEN excluded.audio_transcription != '' THEN excluded.audio_transcription ELSE analyses.audio_transcription END,
                        text_analysis         = CASE WHEN excluded.text_analysis != '' THEN excluded.text_analysis ELSE analyses.text_analysis END,
                        source_hashtags       = excluded.source_hashtags,
                        embedding             = CASE WHEN excluded.embedding != '' THEN excluded.embedding ELSE analyses.embedding END,
                        analysis_version      = excluded.analysis_version,
                        language              = excluded.language,
                        media_files           = CASE WHEN excluded.media_files != '[]' THEN excluded.media_files ELSE analyses.media_files END,
                        importance            = CASE WHEN excluded.importance IS NOT NULL AND analyses.importance_source IS NOT 'manual'
                                                     THEN excluded.importance ELSE analyses.importance END,
                        importance_source     = CASE WHEN excluded.importance IS NOT NULL AND analyses.importance_source IS NOT 'manual'
                                                     THEN 'ai' ELSE analyses.importance_source END,
                        ai_importance         = CASE WHEN excluded.importance IS NOT NULL THEN excluded.importance ELSE analyses.ai_importance END,
                        importance_model      = CASE WHEN excluded.importance IS NOT NULL THEN excluded.importance_model ELSE analyses.importance_model END,
                        model_used            = excluded.model_used,
                        transcription_backend = excluded.transcription_backend,
                        caption               = CASE WHEN excluded.caption != '' THEN excluded.caption ELSE analyses.caption END,
                        date_saved            = CASE WHEN excluded.date_saved IS NOT NULL THEN excluded.date_saved ELSE analyses.date_saved END,
                        importance_reason     = CASE WHEN excluded.importance_reason IS NOT NULL THEN excluded.importance_reason ELSE analyses.importance_reason END,
                        analyzers_current_at  = CASE WHEN excluded.analyzers_current_at IS NOT NULL THEN excluded.analyzers_current_at ELSE analyses.analyzers_current_at END,
                        visual_failed         = COALESCE(?, analyses.visual_failed)
                """, (shortcode, url, username, content_type, now, now, post_date, likes,
                      thumbnail, title, summary, tags_json, music, category_json,
                      visual_analysis, audio_transcription, text_analysis, source_hashtags_json, "",
                      version, language_json, media_files_json, importance,
                      model_used or "", transcription_backend or "", caption or "", date_saved, importance_reason,
                      now if analyzers_current else None,
                      _vf,
                      importance, None if importance is None else "ai",
                      None if importance is None else importance_model,
                      _vf))

                # The embedding is stored beside the row, not in it. None/empty
                # on this call keeps whatever is stored (in either place).
                if embedding_json:
                    self._conn.execute(
                        "INSERT INTO post_embeddings (shortcode, embedding) VALUES (?, ?) "
                        "ON CONFLICT(shortcode) DO UPDATE SET embedding = excluded.embedding",
                        (shortcode, embedding_json),
                    )
                    self._conn.execute(
                        "UPDATE analyses SET embedding = '' WHERE shortcode = ? AND embedding != ''",
                        (shortcode,),
                    )

                # Restore any eloquence score stashed by hard_delete_post() (force
                # re-analysis) — see that method and eloquence_stash's comment in
                # _create_tables. No-op for a normal first-time save/UPSERT where
                # nothing was ever stashed for this shortcode.
                stashed = self._conn.execute(
                    "SELECT is_eloquent, eloquence_rationale, is_tutorial, eloquence_reviewed "
                    "FROM eloquence_stash WHERE shortcode = ?",
                    (shortcode,)
                ).fetchone()
                if stashed:
                    self._conn.execute(
                        "UPDATE analyses SET is_eloquent = ?, eloquence_rationale = ?, is_tutorial = ?, "
                        "eloquence_reviewed = ? WHERE shortcode = ?",
                        (stashed[0], stashed[1], stashed[2], stashed[3], shortcode),
                    )
                    self._conn.execute("DELETE FROM eloquence_stash WHERE shortcode = ?", (shortcode,))

                self._conn.commit()
            self._sync_trusted_authors_board(username, shortcode)
            print(f"[OK] Analysis saved to database ({shortcode})")
            return True
        except Exception as e:
            print(f"[WARNING]  Error saving to database: {e}")
            import traceback
            traceback.print_exc()
            return False

    @_write
    def update_embedding(self, shortcode, embedding) -> bool:
        """Set (or overwrite) just the embedding for an existing post — used
        by the backfill script so it doesn't need to re-run full analysis."""
        if not self.is_connected():
            return False
        try:
            if not self._conn.execute(
                "SELECT 1 FROM analyses WHERE shortcode = ?", (shortcode,)
            ).fetchone():
                return False
            self._conn.execute(
                "INSERT INTO post_embeddings (shortcode, embedding) VALUES (?, ?) "
                "ON CONFLICT(shortcode) DO UPDATE SET embedding = excluded.embedding",
                (shortcode, json.dumps(embedding)),
            )
            self._conn.execute(
                "UPDATE analyses SET embedding = '' WHERE shortcode = ? AND embedding != ''",
                (shortcode,),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating embedding: {e}")
            return False

    @_write
    def update_caption(self, shortcode, caption) -> bool:
        """Set just the raw Instagram caption for an existing post — used by
        scripts/migrations/backfill_captions.py so it doesn't need to re-run analysis."""
        if not self.is_connected():
            return False
        try:
            self._conn.execute(
                "UPDATE analyses SET caption = ? WHERE shortcode = ?",
                (caption, shortcode),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating caption: {e}")
            return False

    @_write
    def update_date_saved(self, shortcode, date_saved) -> bool:
        """Set the real Instagram save date for an existing post — used by
        scripts/migrations/backfill_date_saved.py. (Live imports set this at analysis
        time instead, via save_analysis()'s date_saved param — see
        AnalyzeRequest.date_saved in api.py.)"""
        if not self.is_connected():
            return False
        try:
            self._conn.execute(
                "UPDATE analyses SET date_saved = ? WHERE shortcode = ?",
                (date_saved, shortcode),
            )
            self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating date_saved: {e}")
            return False

    @_write
    def update_importance(self, shortcode, importance, importance_reason=None, importance_model=None) -> bool:
        """Set the model's importance score (with its justification and the
        model's id) for an existing post and stamp it as reviewed under CURRENT_ANALYSIS_VERSION — used
        by the backfill script so it doesn't need to re-run full analysis.
        Bumping the version here is what clears the post from the
        'needs_review' queue the version-6 bump otherwise flagged it into.
        A score set by hand stays in effect; only the model's own is updated."""
        if not self.is_connected():
            return False
        try:
            with self._write_lock:
                self._conn.execute(
                    "UPDATE analyses SET "
                    "importance = CASE WHEN importance_source IS 'manual' THEN importance ELSE ? END, "
                    "importance_source = CASE WHEN importance_source IS 'manual' THEN 'manual' ELSE 'ai' END, "
                    "ai_importance = ?, importance_model = ?, importance_reason = ?, analysis_version = ? "
                    "WHERE shortcode = ?",
                    (importance, importance, importance_model, importance_reason, CURRENT_ANALYSIS_VERSION, shortcode),
                )
                self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating importance: {e}")
            return False

    @_write
    def set_manual_importance(self, shortcode, importance) -> bool:
        """Put a person's own 1-5 score in effect, keeping the model's in
        ai_importance. None drops the manual score and goes back to the
        model's (unscored if there is none). False if the post doesn't exist."""
        if not self.is_connected():
            return False
        now = datetime.utcnow().isoformat()
        if importance is None:
            cur = self._conn.execute(
                "UPDATE analyses SET importance = ai_importance, "
                "importance_source = CASE WHEN ai_importance IS NULL THEN NULL ELSE 'ai' END, updated_at = ? "
                "WHERE shortcode = ? AND importance_source IS 'manual'",
                (now, shortcode),
            )
            found = cur.rowcount > 0 or self._conn.execute(
                "SELECT 1 FROM analyses WHERE shortcode = ?", (shortcode,)
            ).fetchone() is not None
        else:
            # A row not labelled yet (see run_startup_maintenance()) still has
            # the model's score only in `importance`.
            found = self._conn.execute(
                "UPDATE analyses SET "
                "ai_importance = CASE WHEN importance_source IS NULL THEN importance ELSE ai_importance END, "
                "importance = ?, importance_source = 'manual', updated_at = ? WHERE shortcode = ?",
                (importance, now, shortcode),
            ).rowcount > 0
        self._conn.commit()
        return found

    def get_posts_missing_importance(self, include_scored: bool = False):
        """Return [{shortcode, username, title, summary, tags, category}, ...]
        for posts to (re-)score — used by the backfill script.

        By default only posts with no score yet (importance IS NULL).
        Pass include_scored=True to return every post, e.g. to re-score the
        whole library after a rubric/prompt change (see CURRENT_ANALYSIS_VERSION
        history) rather than only filling in gaps.
        """
        if not self.is_connected():
            return []
        try:
            query = "SELECT shortcode, username, title, summary, tags, category FROM analyses"
            if not include_scored:
                query += " WHERE importance IS NULL"
            cur = self._conn.execute(query)
            out = []
            for shortcode, username, title, summary, tags_json, category_json in cur.fetchall():
                try:
                    tags = json.loads(tags_json) if tags_json else []
                except Exception:
                    tags = []
                try:
                    category = json.loads(category_json) if category_json else []
                except Exception:
                    category = []
                out.append({
                    "shortcode": shortcode, "username": username, "title": title,
                    "summary": summary, "tags": tags, "category": category,
                })
            return out
        except Exception as e:
            print(f"[WARNING]  Error fetching posts missing importance: {e}")
            return []

    def get_posts_missing_embedding(self):
        """Return [{shortcode, title, summary, tags: [...]}, ...] for every
        post that doesn't have an embedding yet — used by the backfill script."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.execute(
                "SELECT shortcode, title, summary, tags FROM analyses "
                f"WHERE {EMBEDDING_SQL} = ''"
            )
            out = []
            for shortcode, title, summary, tags_json in cur.fetchall():
                try:
                    tags = json.loads(tags_json) if tags_json else []
                except Exception:
                    tags = []
                out.append({"shortcode": shortcode, "title": title, "summary": summary, "tags": tags})
            return out
        except Exception as e:
            print(f"[WARNING]  Error fetching posts missing embedding: {e}")
            return []

    def get_all_embeddings(self):
        """Return [{shortcode, embedding: [float,...]}] for every post that
        has one — used by the semantic search endpoint."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.execute(
                f"SELECT shortcode, {EMBEDDING_SQL} FROM analyses "
                f"WHERE {EMBEDDING_SQL} != '' "
                f"AND {self._visible_sql()}"
            )
            out = []
            for shortcode, emb_json in cur.fetchall():
                try:
                    out.append({"shortcode": shortcode, "embedding": json.loads(emb_json)})
                except Exception:
                    continue
            return out
        except Exception as e:
            print(f"[WARNING]  Error fetching embeddings: {e}")
            return []

    def get_embeddings_fingerprint(self) -> str:
        """Cheap change-detector for the set returned by get_all_embeddings().

        Reads only each vector's length and first 64 characters of JSON text
        (its first few floats at full precision) in SQL, never the full ~30 KB
        vectors, so it's safe to compute on every /export. Changes whenever a
        post gains, loses (deleted/hidden) or changes its embedding — how
        GET /embeddings and serendipid-web decide whether their cached vectors
        are stale.
        """
        if not self.is_connected():
            return ""
        try:
            cur = self._conn.execute(
                f"SELECT shortcode, length({EMBEDDING_SQL}), substr({EMBEDDING_SQL}, 1, 64) FROM analyses "
                f"WHERE {EMBEDDING_SQL} != '' "
                f"AND {self._visible_sql()} ORDER BY shortcode"
            )
            h = hashlib.sha256()
            for shortcode, length, prefix in cur.fetchall():
                h.update(f"{shortcode}\0{length}\0{prefix}\n".encode("utf-8"))
            return h.hexdigest()[:32]
        except Exception as e:
            print(f"[WARNING]  Error fingerprinting embeddings: {e}")
            return ""

    def get_recent(self, limit=10):
        """Return the most recently analysed posts (excludes soft-deleted)."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                f"SELECT *, {_is_sensitive_column()} FROM analyses WHERE {self._visible_sql()} ORDER BY analyzed_at DESC LIMIT ?", (limit,)
            )
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error retrieving recent: {e}")
            return []

    def get_recent_light(self, limit=50, offset=0, sort="recent"):
        """Return recent posts with only UI-essential fields (no analysis blobs).

        sort: "recent" (default, analyzed_at DESC), "importance" (importance
        DESC, unscored posts last, analyzed_at DESC as tie-breaker),
        "date_saved" (real Instagram save date, oldest first — see
        scripts/migrations/backfill_date_saved.py; posts without a known date_saved
        continue by analyzed_at ASC, forming one continuous oldest-to-newest
        timeline), or "post_date" (the content's own publish date, oldest
        first, same analyzed_at ASC fallback for posts with no post_date —
        a distinct axis from date_saved: "when was this posted" vs. "when
        did I save it").
        """
        if not self.is_connected():
            return []
        order_clause = (
            "ORDER BY importance IS NULL, importance DESC, analyzed_at DESC"
            if sort == "importance" else
            "ORDER BY date_saved IS NULL, date_saved ASC, analyzed_at ASC"
            if sort == "date_saved" else
            "ORDER BY post_date IS NULL, post_date ASC, analyzed_at ASC"
            if sort == "post_date" else
            "ORDER BY analyzed_at DESC"
        )
        try:
            cur = self._conn.cursor()
            cur.execute(
                f"SELECT {self.LIGHT_COLUMNS} FROM analyses "
                f"WHERE {self._visible_sql()} "
                f"{order_clause} LIMIT ? OFFSET ?",
                (limit, offset)
            )
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error retrieving recent (light): {e}")
            return []

    def get_vision_failed_posts(self):
        """Posts saved with visual_failed = 1 (the vision step failed for at
        least one file), newest first, light columns only."""
        if not self.is_connected():
            return []
        cur = self._conn.cursor()
        cur.execute(
            f"SELECT {self.LIGHT_COLUMNS} FROM analyses "
            f"WHERE visual_failed = 1 AND {self._visible_sql()} "
            f"ORDER BY analyzed_at DESC"
        )
        return [self._row_to_dict(r) for r in cur.fetchall()]

    def get_known_shortcodes(self, shortcodes):
        """Which of `shortcodes` already have a row: `(saved, deleted)` sets.
        `deleted` are soft-deleted rows, which POST /analyze answers with 410;
        `saved` is everything else, which it answers from cache. Sensitive
        posts count as saved, same as /analyze. Lets an import know up front
        how many posts are actually new."""
        saved, deleted = set(), set()
        if not self.is_connected():
            return saved, deleted
        codes = [c for c in dict.fromkeys(shortcodes) if c]
        for start in range(0, len(codes), 500):
            chunk = codes[start:start + 500]
            marks = ",".join("?" * len(chunk))
            for code, hidden in self._conn.execute(
                f"SELECT shortcode, is_hidden FROM analyses WHERE shortcode IN ({marks})", chunk
            ):
                (deleted if hidden == 1 else saved).add(code)
        return saved, deleted

    def get_posts_since(self, updated_after: str, limit=1000):
        """Return posts updated after the given ISO timestamp (delta sync).
        Includes soft-deleted posts so the app knows to hide them, but never
        sensitive-folder posts unless --show-sensitive (core/sensitive.py)."""
        if not self.is_connected():
            return []
        sensitive_filter = "" if show_sensitive() else f"AND shortcode NOT IN ({_sensitive_shortcodes_sql()}) "
        try:
            cur = self._conn.cursor()
            cur.execute(
                f"SELECT {self.LIGHT_COLUMNS} FROM analyses "
                "WHERE updated_at > ? "
                f"{sensitive_filter}"
                "ORDER BY updated_at ASC LIMIT ?",
                (updated_after, limit)
            )
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting posts since {updated_after}: {e}")
            return []

    def get_deleted_since(self, since: str):
        """Return shortcodes of posts deleted after the given ISO timestamp."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                "SELECT shortcode, deleted_at FROM deleted_log WHERE deleted_at > ? ORDER BY deleted_at ASC",
                (since,)
            )
            return [{"shortcode": r["shortcode"], "deleted_at": r["deleted_at"]} for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting deleted since {since}: {e}")
            return []

    def get_total_count(self):
        """Return total number of visible (non-hidden) posts."""
        if not self.is_connected():
            return 0
        try:
            cur = self._conn.cursor()
            cur.execute(f"SELECT COUNT(*) FROM analyses WHERE {self._visible_sql()}")
            return cur.fetchone()[0]
        except Exception as e:
            print(f"[WARNING]  Error getting total count: {e}")
            return 0

    def get_by_category(self, category, limit=20):
        """Return all analyses tagged with the given category (a post can have
        more than one). Matches new JSON-array rows via substring containment
        and old plain-string rows via exact match. Excludes soft-deleted."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            like_pattern = f'%"{category}"%'
            cur.execute(
                f"SELECT *, {_is_sensitive_column()} FROM analyses WHERE (category = ? OR category LIKE ?) "
                f"AND {self._visible_sql()} ORDER BY analyzed_at DESC LIMIT ?",
                (category, like_pattern, limit)
            )
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error retrieving by category: {e}")
            return []

    def search_tags(self, tags, limit=20):
        """
        Search analyses by one or more tags (case-insensitive substring match
        against the JSON-encoded tags column).

        Args:
            tags: str or list[str]
            limit: int
        """
        if not self.is_connected():
            return []
        try:
            if isinstance(tags, str):
                tags = [tags]
            cur = self._conn.cursor()
            conditions = " OR ".join(["LOWER(tags) LIKE ?" for _ in tags])
            params = [f"%{t.lower()}%" for t in tags] + [limit]
            cur.execute(
                f"SELECT *, {_is_sensitive_column()} FROM analyses WHERE ({conditions}) AND {self._visible_sql()} ORDER BY analyzed_at DESC LIMIT ?",
                params
            )
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error searching tags: {e}")
            return []

    def get_stats(self):
        """Return basic statistics about the database."""
        if not self.is_connected():
            return {
                "document_count": 0,
                "total_posts": 0,
                "total_collections": 0,
                "storage_mb": 0,
                "categories": {},
                "capacity_used": "N/A",
            }
        try:
            cur = self._conn.cursor()

            cur.execute(f"SELECT COUNT(*) FROM analyses WHERE {self._visible_sql()}")
            total = cur.fetchone()[0]

            if show_sensitive():
                cur.execute("SELECT COUNT(*) FROM collections")
            else:
                cur.execute(f"SELECT COUNT(*) FROM collections WHERE lower(trim(name)) NOT IN ({_sensitive_names_sql()})")
            total_collections = cur.fetchone()[0]

            # category is stored as a JSON array (or a legacy plain string) —
            # tally each label a post carries rather than grouping on the raw
            # column value, since one post can now have multiple categories.
            cur.execute(
                f"SELECT category FROM analyses WHERE {self._visible_sql()}"
            )
            category_counts = {}
            for r in cur.fetchall():
                raw_cat = r["category"]
                if not raw_cat:
                    category_counts["Uncategorized"] = category_counts.get("Uncategorized", 0) + 1
                    continue
                try:
                    labels = json.loads(raw_cat)
                    if not isinstance(labels, list):
                        labels = [str(labels)]
                except Exception:
                    labels = [raw_cat]
                if not labels:
                    category_counts["Uncategorized"] = category_counts.get("Uncategorized", 0) + 1
                for label in labels:
                    category_counts[label] = category_counts.get(label, 0) + 1

            storage_bytes = self.db_path.stat().st_size if self.db_path.exists() else 0
            storage_mb = round(storage_bytes / (1024 * 1024), 2)

            return {
                "document_count": total,
                "total_posts": total,
                "total_collections": total_collections,
                "storage_mb": storage_mb,
                "categories": category_counts,
                "capacity_used": "N/A (local SQLite)"
            }
        except Exception as e:
            print(f"[WARNING]  Error getting stats: {e}")
            return {
                "document_count": 0,
                "total_posts": 0,
                "total_collections": 0,
                "storage_mb": 0,
                "categories": {},
                "capacity_used": "N/A",
            }

    def get_all_posts(self, limit: int = 50000, offset: int = 0) -> list:
        """Return all posts for export (excludes soft-deleted)."""
        if not self.is_connected():
            return []
        try:
            cur = self._conn.cursor()
            cur.execute(
                f"SELECT *, {EMBEDDING_SQL} AS _stored_embedding, {_is_sensitive_column()} "
                f"FROM analyses WHERE {self._visible_sql()} ORDER BY analyzed_at DESC LIMIT ? OFFSET ?",
                (limit, offset)
            )
            posts = [self._row_to_dict(r) for r in cur.fetchall()]
            for post in posts:
                # Exports keep carrying the vector under its usual key.
                post["embedding"] = post.pop("_stored_embedding", "")
            return posts
        except Exception as e:
            print(f"[WARNING]  Error getting all posts for export: {e}")
            return []

    def get_posts_by_shortcodes(self, shortcodes: list) -> list:
        """Batch-fetch full analyses rows for a list of shortcodes (used by
        the rescan endpoints instead of N separate check_cache() calls)."""
        if not self.is_connected() or not shortcodes:
            return []
        try:
            placeholders = ",".join("?" for _ in shortcodes)
            cur = self._conn.cursor()
            cur.execute(f"SELECT * FROM analyses WHERE shortcode IN ({placeholders})", shortcodes)
            return [self._row_to_dict(r) for r in cur.fetchall()]
        except Exception as e:
            print(f"[WARNING]  Error getting posts by shortcodes: {e}")
            return []

    # ------------------------------------------------------------------
    # Post management
    # ------------------------------------------------------------------

    @_write
    def delete_post(self, shortcode):
        """Soft-delete a post (is_hidden=1). Data kept for re-add reuse. Returns True if updated."""
        if not self.is_connected():
            return False
        try:
            now = datetime.utcnow().isoformat()
            cur = self._conn.execute(
                "UPDATE analyses SET is_hidden = 1, updated_at = ? WHERE shortcode = ?",
                (now, shortcode)
            )
            if cur.rowcount > 0:
                # Record in deleted_log so mobile app can sync deletions
                self._conn.execute(
                    "INSERT OR REPLACE INTO deleted_log (shortcode, deleted_at) VALUES (?, ?)",
                    (shortcode, now)
                )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error soft-deleting post: {e}")
            return False

    @_write
    def hard_delete_post(self, shortcode):
        """Permanently remove a post row. Returns True if deleted.

        No longer called by force re-analysis (POST /analyze force=true now
        keeps the row and lets save_analysis()'s upsert overwrite it, so a
        failed re-analysis can't lose the post) — kept for callers that
        really do want the row gone.

        Stashes is_eloquent/eloquence_rationale/is_tutorial into
        eloquence_stash first (if the post had actually been scored) — see
        that table's comment in _create_tables for why this is needed.
        save_analysis() restores from the stash right after the fresh row
        is inserted."""
        if not self.is_connected():
            return False
        try:
            row = self._conn.execute(
                "SELECT is_eloquent, eloquence_rationale, is_tutorial, eloquence_reviewed "
                "FROM analyses WHERE shortcode = ?",
                (shortcode,)
            ).fetchone()
            if row and row[0] is not None:
                self._conn.execute(
                    """INSERT OR REPLACE INTO eloquence_stash
                       (shortcode, is_eloquent, eloquence_rationale, is_tutorial, eloquence_reviewed, stashed_at)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (shortcode, row[0], row[1], row[2], row[3], datetime.utcnow().isoformat()),
                )
            cur = self._conn.execute(
                "DELETE FROM analyses WHERE shortcode = ?",
                (shortcode,)
            )
            self._conn.execute("DELETE FROM post_embeddings WHERE shortcode = ?", (shortcode,))
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error hard-deleting post: {e}")
            return False

    # Columns save_analysis() never writes, restorable from a /export
    # backup by restore_post_extras() below.
    _RESTORABLE_EXTRA_COLUMNS = (
        "analyzed_at", "analyzers_current_at", "enjoyment_rating",
        "perceived_importance_rating", "should_revisit", "is_eloquent",
        "eloquence_rationale", "is_tutorial", "eloquence_reviewed",
        "visual_failed", "rated_at", "eloquence_ignored",
    )

    @_write
    def restore_post_extras(self, shortcode, post: dict) -> bool:
        """POST /import only: copy the user-owned and timestamp columns of
        an exported post onto its freshly saved row. Only keys actually
        present in `post` are written, and never as NULL over a value —
        an export from an older backend simply lacks the newer ones."""
        if not self.is_connected():
            return False
        updates = {}
        for col in self._RESTORABLE_EXTRA_COLUMNS:
            value = post.get(col)
            if value is None:
                continue
            if isinstance(value, bool):
                value = 1 if value else 0
            if not isinstance(value, (str, int, float)):
                continue
            updates[col] = value
        # Restored as a set, NULLs included: together they say whose score it
        # is. A backup from before importance_source only has model scores.
        if post.get("importance") is not None:
            updates["importance"] = post["importance"]
            if post.get("importance_source") in ("ai", "manual"):
                for col in ("importance_source", "ai_importance", "importance_model"):
                    updates[col] = post.get(col)
            else:
                updates.update(importance_source="ai", ai_importance=post["importance"], importance_model=None)
        if not updates:
            return True
        try:
            with self._write_lock:
                self._conn.execute(
                    f"UPDATE analyses SET {', '.join(f'{c} = ?' for c in updates)} WHERE shortcode = ?",
                    (*updates.values(), shortcode),
                )
                self._conn.commit()
            return True
        except Exception as e:
            print(f"[WARNING]  Error restoring extra columns for {shortcode}: {e}")
            return False

    @_write
    def prune_after_replace_import(self, keep_shortcodes, keep_collection_ids) -> dict:
        """Final step of POST /import mode=replace: drop every post and
        collection the imported file didn't contain, and clear the queue.
        Runs only after every import write succeeded, in one transaction,
        so 'replace' can no longer end with an emptied library. The two
        permanently seeded collections are always kept."""
        removed = {"posts": 0, "collections": 0}
        if not self.is_connected():
            return removed
        keep_collection_ids = set(keep_collection_ids) | {"default_watch_later", "iphone_shares"}
        with self._write_lock:
            try:
                self._conn.execute("CREATE TEMP TABLE IF NOT EXISTS _import_keep (id TEXT PRIMARY KEY)")
                self._conn.execute("DELETE FROM _import_keep")
                self._conn.executemany(
                    "INSERT OR IGNORE INTO _import_keep (id) VALUES (?)", [(s,) for s in keep_shortcodes]
                )
                cur = self._conn.execute(
                    "DELETE FROM analyses WHERE shortcode NOT IN (SELECT id FROM _import_keep)"
                )
                removed["posts"] = cur.rowcount
                self._conn.execute(
                    "DELETE FROM post_embeddings WHERE shortcode NOT IN (SELECT shortcode FROM analyses)"
                )
                self._conn.execute("DELETE FROM _import_keep")
                self._conn.executemany(
                    "INSERT OR IGNORE INTO _import_keep (id) VALUES (?)", [(c,) for c in keep_collection_ids]
                )
                cur = self._conn.execute(
                    "DELETE FROM collections WHERE id NOT IN (SELECT id FROM _import_keep)"
                )
                removed["collections"] = cur.rowcount
                self._conn.execute("DELETE FROM processing_queue")
                self._conn.execute("DELETE FROM _import_keep")
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
        return removed

    @_write
    def restore_post(self, shortcode):
        """Restore a soft-deleted post (is_hidden=0). Returns True if updated."""
        if not self.is_connected():
            return False
        try:
            cur = self._conn.execute(
                "UPDATE analyses SET is_hidden = 0, updated_at = ? WHERE shortcode = ?",
                (datetime.utcnow().isoformat(), shortcode)
            )
            self._conn.commit()
            return cur.rowcount > 0
        except Exception as e:
            print(f"[WARNING]  Error restoring post: {e}")
            return False

    @_write
    def update_post(self, shortcode, updates):
        """
        Update specific fields of a post.

        Args:
            shortcode: Instagram post shortcode
            updates: dict of allowed fields (category, language, media_files, title, summary, reviewed)

            'reviewed': True is a write-only shorthand — it doesn't map to a
            real column. It means "I looked at this post and the existing
            analysis is good enough, don't flag it again" without re-running
            the (costly) analysis pipeline. It's translated into stamping
            analysis_version = CURRENT_ANALYSIS_VERSION, which is exactly
            what a real re-analysis would have stamped anyway.

        Returns:
            bool: True if updated
        """
        if not self.is_connected():
            return False
        try:
            if updates.pop("reviewed", False):
                updates["analysis_version"] = CURRENT_ANALYSIS_VERSION
            if "category" in updates:
                cat = updates["category"]
                if isinstance(cat, list):
                    updates["category"] = json.dumps([c.strip() for c in cat if c and str(c).strip()])
                elif cat:
                    updates["category"] = json.dumps([c.strip() for c in str(cat).split(',') if c.strip()])
                else:
                    updates["category"] = json.dumps([])
            if "language" in updates:
                lang = updates["language"]
                if isinstance(lang, list):
                    updates["language"] = json.dumps([l.strip() for l in lang if l and str(l).strip()])
                elif lang:
                    updates["language"] = json.dumps([l.strip() for l in str(lang).split(',') if l.strip()])
                else:
                    updates["language"] = json.dumps([])
            if "media_files" in updates:
                mf = updates["media_files"]
                if isinstance(mf, list):
                    updates["media_files"] = json.dumps([m.strip() for m in mf if m and str(m).strip()])
                elif mf:
                    updates["media_files"] = json.dumps([m.strip() for m in str(mf).split(',') if m.strip()])
                else:
                    updates["media_files"] = json.dumps([])
            # Setting (not clearing) a rating dates it — see analyses.rated_at.
            if updates.get("enjoyment_rating") or updates.get("perceived_importance_rating"):
                updates["rated_at"] = datetime.utcnow().isoformat()
            updates["updated_at"] = datetime.utcnow().isoformat()
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            values = list(updates.values()) + [shortcode]
            cur = self._conn.execute(
                f"UPDATE analyses SET {set_clause} WHERE shortcode = ?", values
            )
            self._conn.commit()
            if cur.rowcount == 0:
                print(f"[WARNING]  Post not found: {shortcode}")
                return False
            print(f"[OK] Updated post: {shortcode}")
            return True
        except Exception as e:
            print(f"[WARNING]  Error updating post: {e}")
            return False
