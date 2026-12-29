"""
Schema: table creation, additive migrations, indexes, the analysis changelog and once-per-server-start data maintenance.

A mixin of core.database.Database — see that module for how the class is
assembled. Methods here use self._conn / self._write_lock, which Database
sets up.
"""

import sqlite3
from datetime import datetime
from core.db.base import LEGACY_RATING_DATE, PRE_V9_TRANSCRIPT_PROMPT_CAP, _write


class SchemaMixin:
    def _create_tables(self):
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS analyses (
                shortcode           TEXT PRIMARY KEY,
                url                 TEXT,
                username            TEXT,
                content_type        TEXT DEFAULT 'instagram',
                analyzed_at         TEXT,
                updated_at          TEXT,
                post_date           TEXT,
                likes               INTEGER DEFAULT 0,
                thumbnail           TEXT DEFAULT '',
                title               TEXT,
                summary             TEXT,
                tags                TEXT,
                music               TEXT,
                category            TEXT,
                visual_analysis     TEXT,
                audio_transcription TEXT,
                text_analysis       TEXT
            );

            CREATE TABLE IF NOT EXISTS processing_queue (
                shortcode   TEXT PRIMARY KEY,
                url         TEXT,
                status      TEXT DEFAULT 'queued',
                position    INTEGER,
                added_at    TEXT,
                started_at  TEXT,
                updated_at  TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_analyses_category    ON analyses (category);
            CREATE INDEX IF NOT EXISTS idx_analyses_analyzed_at ON analyses (analyzed_at DESC);
            CREATE INDEX IF NOT EXISTS idx_queue_status         ON processing_queue (status);
            CREATE INDEX IF NOT EXISTS idx_queue_position       ON processing_queue (position);
        """)
        self._conn.commit()

        # Migration: add content_type to databases that predate this column
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN content_type TEXT DEFAULT 'instagram'")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass  # Column already exists – expected on most runs

        # Migration: add thumbnail column
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN thumbnail TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add source_hashtags column — original hashtags from the
        # source platform (e.g. Instagram export), kept separate from the
        # AI-generated 'tags' column so both are independently searchable.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN source_hashtags TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add embedding column — JSON-encoded float vector
        # (OpenAI text-embedding-3-small) generated from title+summary+tags,
        # used for semantic search / similarity. Brute-force cosine
        # similarity in Python is fast enough at this dataset's scale, so no
        # vector-search extension (e.g. sqlite-vec) is needed.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN embedding TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add retry columns to processing_queue
        for _col, _dflt in [
            ("retry_after",  "TEXT"),
            ("attempts",     "INTEGER DEFAULT 0"),
            ("reason",       "TEXT"),
            ("content_type", "TEXT"),
            # Client-supplied caption/hashtags hint (see AnalyzeRequest) — kept
            # on the queue row so a busy server queuing the request doesn't
            # drop this context before queue_worker eventually spawns main.py.
            ("caption",      "TEXT"),
            ("hashtags",     "TEXT"),
            # Same idea for date_saved (see AnalyzeRequest.date_saved) — the
            # real Instagram save date the import scripts look up per-post
            # from saved_posts.json, threaded through exactly like
            # caption/hashtags so it isn't lost if this request has to wait
            # in the queue before queue_worker spawns main.py for it.
            ("date_saved",   "TEXT"),
            # Manually uploaded media (POST /manual-upload, core/manual_media.py):
            # the temp/ folder to analyze *instead of* downloading from
            # Instagram. Persisted for the same reason as caption/hashtags
            # above — max_concurrent is 1, so a manual upload arriving while
            # anything else is analyzing has to wait in the queue, and a
            # queued row that lost this would come back as a plain download
            # attempt: the exact attempt that already failed.
            ("media_folder", "TEXT"),
            # force=true on POST /analyze: re-analyze a post that already
            # has a row (main.py --force skips its cache short-circuit).
            # Persisted like the columns above so a forced request that has
            # to wait in the queue, or gets scheduled for retry, is still
            # forced when it finally runs.
            ("force",        "INTEGER DEFAULT 0"),
        ]:
            try:
                self._conn.execute(
                    f"ALTER TABLE processing_queue ADD COLUMN {_col} {_dflt}"
                )
                self._conn.commit()
            except sqlite3.OperationalError:
                pass  # already exists

        try:
            self._conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_queue_retry ON processing_queue (status, retry_after)"
            )
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Create content_type index only after the column is guaranteed to exist
        try:
            self._conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_analyses_content_type ON analyses (content_type)"
            )
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add is_hidden for soft-delete support
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN is_hidden INTEGER DEFAULT 0")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add analysis_version — see CURRENT_ANALYSIS_VERSION above.
        # Existing rows default to 0, so they're automatically flagged
        # 'needs_review' relative to any versioned pipeline change.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN analysis_version INTEGER DEFAULT 0")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # (The version-8 → 9 restamp of unaffected posts is data, not schema:
        # it lives in run_startup_maintenance() below.)

        # Migration: add language — JSON array of content language(s), same
        # storage pattern as category. See core/languages.py.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN language TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add media_files — JSON array of filenames permanently
        # stored under media/<shortcode>/ (video, extracted audio, thumbnail,
        # or numbered carousel items). See core/media_store.py. Empty for
        # posts with no locally-downloaded media (YouTube, web pages).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN media_files TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add importance — 1-5 rating of how much lasting/reusable
        # value a post has (see core/importance.py). NULL (not 0) for posts
        # saved before this feature existed or where the model's field was
        # unparseable, so "no score yet" is distinguishable from "scored low".
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN importance INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add importance_reason — the model's justification for
        # the importance score above (see core/importance.py's
        # IMPORTANCE_PROMPT, which now requires a justification alongside
        # the 1-5 number rather than treating it as optional). NULL for
        # posts scored before this was tracked; not a CURRENT_ANALYSIS_VERSION
        # bump on its own since the score itself is unchanged, only whether
        # its reasoning is retained.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN importance_reason TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass  # already exists

        # Migration: where `importance` came from. `importance` is always the
        # score in effect; importance_source says whose it is: 'ai' or
        # 'manual' (set from a post's card, see set_manual_importance()).
        # ai_importance and importance_model are the model's own score and the
        # model id that gave it. They (and importance_reason) are kept, and
        # still updated by re-scoring, while a manual score is in effect, so
        # the two can be compared. importance_model is NULL for scores made
        # before it was recorded; existing scores are labelled 'ai' by
        # run_startup_maintenance().
        for _col, _type in [
            ("importance_source", "TEXT"),
            ("ai_importance", "INTEGER"),
            ("importance_model", "TEXT"),
        ]:
            try:
                self._conn.execute(f"ALTER TABLE analyses ADD COLUMN {_col} {_type} DEFAULT NULL")
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

        # Migration: add analyzers_current_at — when this post's analyzer
        # outputs (visual/audio) were last brought up to date. analyzed_at
        # can't serve for this: it is the feed's "recent" sort key, so a
        # rescan deliberately never moves it — which meant a post first
        # analyzed before one of core/rescan_dates.py's cutoffs stayed
        # "older than the cutoff" forever and had its vision calls redone
        # (and paid for) on every later rescan. core/rescan_plan.py now
        # compares against this column, falling back to analyzed_at for rows
        # that have never been rescanned (NULL here).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN analyzers_current_at TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # post_embeddings — each post's embedding (~30 KB of JSON text), kept
        # out of the analyses row so that listing or sorting posts doesn't
        # drag it through the page cache. save_analysis()/update_embedding()
        # write here and leave analyses.embedding ''; reads use
        # core.db.base.EMBEDDING_SQL, which also finds an embedding still in
        # the old column (rows not yet moved by
        # scripts/migrations/externalize_blobs.py).
        self._conn.execute("""
            CREATE TABLE IF NOT EXISTS post_embeddings (
                shortcode  TEXT PRIMARY KEY,
                embedding  TEXT NOT NULL
            )
        """)
        self._conn.commit()

        # Migration: add visual_failed — 1 when the vision step failed for at
        # least one of this post's video/image files, so the post was saved
        # with a missing (or partial) visual_analysis instead of being
        # retried. Cleared by the next save whose vision step succeeds for
        # every file (a rescan or a forced re-analysis). Listed by
        # GET /vision-failed and core/rescan_plan.py redoes vision for it.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN visual_failed INTEGER DEFAULT 0")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add model_used — the AI Model Router key (e.g.
        # "openai_gpt41", "groq_llama33_70b") that generated this post's
        # title/summary/tags. Empty for posts saved before this was tracked,
        # and for YouTube/webpage posts (not yet wired up to pass it).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN model_used TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add transcription_backend — which Whisper backend
        # produced audio_transcription ("Groq Whisper API" or "Local Whisper
        # (<model>)"). Empty for posts with no audio track or saved before
        # this was tracked.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN transcription_backend TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: enjoyment_rating / perceived_importance_rating — user-driven
        # Netflix-style tri-state ratings (NULL | 'liked' | 'loved'), distinct from
        # the AI-scored `importance` column above. Not a CURRENT_ANALYSIS_VERSION
        # bump — these are user judgments, not pipeline output.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN enjoyment_rating TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN perceived_importance_rating TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: rated_at — when either rating above was last set
        # (update_post() stamps it). Lets the web recommendation engine fade
        # a rating's pull slowly instead of it counting in full forever.
        # Ratings made before this column existed are dated by
        # run_startup_maintenance() (LEGACY_RATING_DATE).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN rated_at TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: should_revisit — a manual per-post flag (serendipid-web's
        # /boards pages) distinct from every AI-scored signal above. Overrides
        # the "already seen" (post_views-derived) white thumbnail overlay with
        # a pink one + label, so a post the user has viewed but wants to come
        # back to doesn't visually disappear into "already handled."
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN should_revisit INTEGER DEFAULT 0")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: is_eloquent / eloquence_rationale — AI-judged verdict on
        # whether audio_transcription reads as oratory-eloquent (see
        # core/eloquence.py), independent of the `importance` rating above.
        # NULL is_eloquent for posts not yet scored, so "not scored" stays
        # distinguishable from "scored not eloquent" (0).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN is_eloquent INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN eloquence_rationale TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: is_tutorial — whether an eloquent post is delivered as a
        # tutorial/how-to (vs. a speech/commentary), see core/eloquence.py's
        # neuroscience/self-improvement domain carve-out. NULL for posts not
        # yet scored.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN is_tutorial INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: eloquence_reviewed — a human has looked at this post on
        # the web /eloquent page and confirmed the AI's "eloquent" verdict
        # (POST /eloquence/approve). Distinct from the override log, which is
        # the opposite decision: this exists so a fresh scoring run's new
        # arrivals can be told apart from posts already reviewed, instead of
        # the two blending into one undifferentiated list. NULL = not yet
        # reviewed. Cleared when a post is overridden to not eloquent.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN eloquence_reviewed INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: eloquence_ignored — 1 when a person marked the post as
        # neither eloquent nor not eloquent (POST /eloquence/ignore).
        # is_eloquent is NULL on such a post, so it counts as an example of
        # neither, and this flag is what keeps it from being scored again.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN eloquence_ignored INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: add caption — the raw Instagram post caption (scraped by
        # instaloader into media/<shortcode>/info.txt), stored verbatim for
        # display under the AI summary. Empty for posts with no caption, non-
        # Instagram posts, or saved before this was tracked (backfilled via
        # scripts/migrations/backfill_captions.py from each post's info.txt).
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN caption TEXT DEFAULT ''")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: saved_order (RETIRED — column kept for backwards
        # compatibility with this codebase's additive-only migration
        # convention, but no longer populated or read anywhere; every row
        # has been reset to NULL). It was a reconstructed relative rank,
        # useful only because Instagram's collection export has no per-post
        # timestamp. Superseded by date_saved below, a real date sourced
        # from saved_posts.json (Instagram's flat "every saved post" export,
        # which does have a real per-post timestamp) — see
        # scripts/migrations/backfill_date_saved.py and backend/CLAUDE.md's "Instagram
        # export import" section for the full story.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN saved_order INTEGER DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: date_saved — the real date a post was saved to
        # Instagram (NOT its content publish date, which is `post_date`
        # above, scraped independently from Instagram's own post metadata).
        # Sourced from saved_posts.json's per-post `timestamp` field —
        # verified against post_date to actually be a save date, not a
        # duplicate publish date: it's always later than post_date, by a
        # wildly varying amount (a day to several months), which is the
        # signature of "whenever I happened to see and save this," not a
        # second copy of the same publish fact. Backfilled once for
        # existing rows via scripts/migrations/backfill_date_saved.py; set for future
        # imports by import_saved_instagram.py passing it straight into
        # POST /analyze (see AnalyzeRequest.date_saved), same pipeline path
        # as caption/hashtags. NULL for posts saved individually (not via
        # the collections-file import flow) or not found in the all-posts
        # lookup file at backfill/import time — never coerced to a fake
        # value.
        try:
            self._conn.execute("ALTER TABLE analyses ADD COLUMN date_saved TEXT DEFAULT NULL")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # import_jobs — tracks a background run of scripts/import_saved_instagram.py
        # (or its _by_collection sibling) kicked off from serendipid-web's
        # /import page. Deliberately a separate table/prefix from
        # /import & /import/file (which restore a Serendipid-format /export
        # backup, a completely different operation) — see api.py's
        # /instagram-export/* routes. A run can take hours (rate-limited,
        # one URL at a time), so it's spawned in a background thread and
        # polled via GET /instagram-export/jobs/{id}, same shape as
        # study_guide_collections' "create row, update as it progresses,
        # poll" pattern.
        try:
            self._conn.execute("""
                CREATE TABLE IF NOT EXISTS import_jobs (
                    id                  TEXT PRIMARY KEY,
                    mode                TEXT,
                    priority_folder     TEXT,
                    reverse_collections INTEGER DEFAULT 1,
                    export_filename     TEXT,
                    status              TEXT DEFAULT 'running',
                    log_tail            TEXT DEFAULT '',
                    error               TEXT,
                    started_at          TEXT,
                    finished_at         TEXT
                )
            """)
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # batch_jobs — resume state for ANALYSIS_MODE=batch (see main.py /
        # core/batch_processor.py). main.py runs as a subprocess and exits
        # right after submitting an OpenAI Batch API job, so everything
        # needed to finish the pipeline later (visual/audio/text extracts,
        # caption/hashtags, thumbnail, media_files, and — once phase 1
        # resolves — the parsed title/summary/tags/category) has to be
        # persisted here rather than kept in memory. Deliberately a separate
        # table rather than extra columns on processing_queue: every existing
        # processing_queue caller (add_to_queue, get_queue, mark_processing,
        # recover_interrupted_items, ...) assumes a small flat row, and this
        # needs a multi-KB JSON blob plus a two-phase / two-sub-batch-id state
        # machine. processing_queue still gets one lightweight row per
        # in-flight item (status='batch', set by enqueue_batch_job below) so
        # existing queue-status visibility keeps working; that status is
        # deliberately distinct from 'processing' so recover_interrupted_items()
        # (which unconditionally resets 'processing' rows back to 'queued' on
        # every startup) never touches an in-flight batch job.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS batch_jobs (
                shortcode            TEXT PRIMARY KEY,
                url                  TEXT,
                content_type         TEXT DEFAULT 'instagram',
                phase                TEXT DEFAULT 'summary_pending',
                summary_batch_id     TEXT,
                importance_batch_id  TEXT,
                embedding_batch_id   TEXT,
                state_json           TEXT,
                created_at           TEXT,
                updated_at           TEXT,
                last_error           TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_batch_jobs_phase ON batch_jobs (phase);
        """)
        self._conn.commit()

        # Migration: analysis_batch_id — the visual+text analysis batch job
        # (one job per reel, bundling one vision request per video/image
        # file plus one text-analysis request), a phase added after
        # batch_jobs' initial ('summary_pending' -> 'scoring_pending')
        # design. A reel now normally starts at phase='analysis_pending'
        # (this column set), advancing to 'summary_pending' once resolved.
        try:
            self._conn.execute("ALTER TABLE batch_jobs ADD COLUMN analysis_batch_id TEXT")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # rescan_batch_jobs — same two-phase shape as batch_jobs above, but
        # for the rescan pipeline (core/rescan_batch_processor.py,
        # scripts/rescan_post.py --batch), which is deliberately separate
        # from first-time analysis (see backend/CLAUDE.md's "Rescan
        # pipeline" section). A SEPARATE table rather than a discriminator
        # column on batch_jobs: every existing batch_jobs caller
        # (get_batch_jobs, advance_batch_job, check_and_advance_batches's two
        # loops) assumes one row per shortcode with a summary_batch_id
        # unique to it. A rescan of a whole version cohort needs many
        # shortcodes sharing ONE summary_batch_id (one shared OpenAI batch
        # job covering the whole cohort, not one job per post) — reusing
        # batch_jobs would force every existing caller to filter around rows
        # shaped differently than they expect, exactly what keeping the two
        # pipelines separate is meant to avoid.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS rescan_batch_jobs (
                shortcode            TEXT PRIMARY KEY,
                url                  TEXT,
                content_type         TEXT DEFAULT 'instagram',
                phase                TEXT DEFAULT 'summary_pending',
                summary_batch_id     TEXT,
                importance_batch_id  TEXT,
                embedding_batch_id   TEXT,
                state_json           TEXT,
                created_at           TEXT,
                updated_at           TEXT,
                last_error           TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_rescan_batch_jobs_phase ON rescan_batch_jobs (phase);
            CREATE INDEX IF NOT EXISTS idx_rescan_batch_jobs_summary_batch_id ON rescan_batch_jobs (summary_batch_id);
        """)
        self._conn.commit()

        # eloquence_batch_jobs — resume state for scripts/score_eloquence.py
        # --batch under ANALYSIS_MODE=batch (core/eloquence_batch_processor.py).
        # Single-phase, unlike batch_jobs/rescan_batch_jobs' two-phase shape:
        # eloquence scoring is one LLM call per post with nothing downstream
        # (no importance/embedding follow-up), so there's only "submitted" ->
        # "resolved", tracked by presence/absence of the row rather than a
        # phase column. Many shortcodes share one batch_id (one shared OpenAI
        # batch job per chunk, same rationale as rescan_batch_jobs above) —
        # that's why this is its own table rather than a column on analyses.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS eloquence_batch_jobs (
                shortcode   TEXT PRIMARY KEY,
                batch_id    TEXT,
                created_at  TEXT,
                updated_at  TEXT,
                last_error  TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_eloquence_batch_jobs_batch_id ON eloquence_batch_jobs (batch_id);
        """)
        self._conn.commit()

        # eloquence_overrides — append-only audit log of human corrections
        # made from serendipid-web's /eloquent page ("Select" -> "Mark as not
        # eloquent"): every time a post the AI judge scored eloquent gets
        # manually flipped to not-eloquent, the AI's original rationale is
        # kept here (not overwritten) specifically so these can be reviewed
        # later — a cluster of overrides with a similar rationale pattern is
        # a signal that ELOQUENCE_PROMPT (core/eloquence.py) needs
        # refinement, not just that individual posts were wrong. Insert-only,
        # never updated/deleted; multiple rows for the same shortcode are
        # possible in principle (re-scored eloquent again, overridden again)
        # and are all kept.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS eloquence_overrides (
                id               INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode        TEXT NOT NULL,
                ai_rationale     TEXT,
                ai_was_tutorial  INTEGER,
                overridden_at    TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_eloquence_overrides_shortcode ON eloquence_overrides (shortcode);
        """)
        self._conn.commit()

        # post_shelves — which posts the Creativity section shows on its Style
        # and Recommendations tabs (core/creative/shelves.py). A post without
        # a row has not been sorted yet; 'none' means sorted, on no shelf.
        # source is 'ai' or 'manual'; the sorter never overwrites 'manual'.
        self._conn.execute("""
            CREATE TABLE IF NOT EXISTS post_shelves (
                shortcode   TEXT PRIMARY KEY,
                shelf       TEXT NOT NULL,   -- 'style' | 'recommendation' | 'none'
                kind        TEXT,            -- 'movie' | 'show' | 'anime' | 'other', recommendations only
                medium      TEXT,            -- what an 'other' is: book, substack, youtube, game, ...
                source      TEXT DEFAULT 'ai',
                model       TEXT,
                created_at  TEXT
            )
        """)
        self._conn.commit()

        # The Creativity section (core/creative/). A post is in it when
        # creative_posts.in_scope = 1; NULL means the text was not enough to
        # decide and its frames have to be looked at. decided_by is 'text',
        # 'frames', 'import' or 'owner', and 'owner' is never overwritten.
        # creative_references holds what the owner marked as "I want to do
        # something like this"; no code ever adds to it by itself.
        # A record and its statements are the same content twice: the record
        # is what the page shows, the statements are what search reads.
        # creative_jobs holds only unfinished work; reserved_usd is the most
        # a request in flight can cost, so the monthly limit holds.
        # creative_rounds is every request for project ideas with its answer;
        # an idea the owner keeps is copied into creative_projects.
        # creative_finds remembers everything "Found for you" ever showed;
        # creative_claims is what the owner said about their own taste.
        # creative_research is web research on a post or a project;
        # creative_sources keeps the text of the pages an answer quotes, so
        # that every quotation can be checked again.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS creative_posts (
                shortcode   TEXT PRIMARY KEY,
                in_scope    INTEGER,
                decided_by  TEXT NOT NULL,
                reason      TEXT,
                model       TEXT,
                created_at  TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_measures (
                shortcode          TEXT PRIMARY KEY,
                extractor_version  INTEGER NOT NULL,
                measured           TEXT NOT NULL,   -- JSON
                created_at         TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_records (
                shortcode          TEXT PRIMARY KEY,
                role               TEXT NOT NULL,
                disciplines        TEXT NOT NULL,   -- JSON list
                one_line           TEXT NOT NULL,
                record             TEXT NOT NULL,   -- JSON
                model              TEXT NOT NULL,
                prompt_version     INTEGER NOT NULL,
                extractor_version  INTEGER,
                usd                REAL,
                created_at         TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_statements (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode  TEXT NOT NULL,
                kind       TEXT NOT NULL,   -- one_line | claim | technique | step | need | item | offer
                text       TEXT NOT NULL,
                basis      TEXT,
                place      TEXT,            -- JSON: t, slide, quote, measure
                embedding  BLOB
            );
            CREATE INDEX IF NOT EXISTS idx_creative_statements_shortcode ON creative_statements (shortcode);
            CREATE VIRTUAL TABLE IF NOT EXISTS creative_statements_fts USING fts5(
                text, content='creative_statements', content_rowid='id',
                tokenize='porter unicode61 remove_diacritics 2'
            );
            CREATE TRIGGER IF NOT EXISTS creative_statements_added AFTER INSERT ON creative_statements BEGIN
                INSERT INTO creative_statements_fts (rowid, text) VALUES (new.id, new.text);
            END;
            CREATE TRIGGER IF NOT EXISTS creative_statements_removed AFTER DELETE ON creative_statements BEGIN
                INSERT INTO creative_statements_fts (creative_statements_fts, rowid, text)
                VALUES ('delete', old.id, old.text);
            END;
            CREATE TABLE IF NOT EXISTS creative_feedback (
                shortcode   TEXT NOT NULL,
                kind        TEXT NOT NULL,
                text        TEXT NOT NULL,   -- the statement the owner marked as wrong
                created_at  TEXT NOT NULL,
                PRIMARY KEY (shortcode, kind, text)
            );
            CREATE TABLE IF NOT EXISTS creative_references (
                shortcode   TEXT PRIMARY KEY,
                created_at  TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_jobs (
                shortcode     TEXT PRIMARY KEY,
                state         TEXT NOT NULL,   -- waiting | sending | sent | failed
                tries         INTEGER NOT NULL DEFAULT 0,
                batch_id      TEXT,
                reserved_usd  REAL NOT NULL DEFAULT 0,
                error         TEXT,
                sending_at    TEXT,
                created_at    TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_spend (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at  TEXT NOT NULL,
                what        TEXT NOT NULL,   -- look | sort | frames | index | ideas | research
                shortcode   TEXT,
                model       TEXT NOT NULL,
                batch_id    TEXT,
                usage       TEXT,            -- JSON, as the API returned it
                usd         REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_creative_spend_created_at ON creative_spend (created_at);
            CREATE TABLE IF NOT EXISTS creative_rounds (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                state           TEXT NOT NULL,   -- working | done | failed
                request         TEXT NOT NULL,   -- JSON: posts, brief, limit, change
                ideas           TEXT,            -- JSON list
                error           TEXT,
                model           TEXT NOT NULL,
                prompt_version  INTEGER NOT NULL,
                reserved_usd    REAL NOT NULL DEFAULT 0,
                created_at      TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_projects (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                title       TEXT NOT NULL,
                status      TEXT NOT NULL,   -- idea | doing | done | dropped
                source      TEXT NOT NULL,   -- app | manual (made by hand before the app could)
                idea        TEXT NOT NULL,   -- JSON
                notes       TEXT NOT NULL DEFAULT '',
                board_id    TEXT,
                round_id    INTEGER,
                position    INTEGER,         -- which idea of the round, from 0
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_research (
                id              INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode       TEXT,            -- a post, or
                project_id      INTEGER,         -- a project
                question        TEXT NOT NULL,   -- '' = how to get the look of the post
                state           TEXT NOT NULL,   -- working | unchecked | done | failed
                source          TEXT NOT NULL,   -- app | manual (made by hand, outside the app)
                answer          TEXT,            -- JSON
                error           TEXT,
                model           TEXT NOT NULL,
                prompt_version  INTEGER,
                usd             REAL NOT NULL DEFAULT 0,
                reserved_usd    REAL NOT NULL DEFAULT 0,
                created_at      TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_sources (
                research_id  INTEGER NOT NULL,
                url          TEXT NOT NULL,
                title        TEXT NOT NULL,
                text         TEXT NOT NULL,
                PRIMARY KEY (research_id, url)
            );
            CREATE TABLE IF NOT EXISTS creative_finds (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                kind         TEXT NOT NULL,   -- see core/creative/found.py
                key          TEXT NOT NULL,   -- the same find never comes twice
                technique    TEXT,
                posts        TEXT NOT NULL,   -- JSON list
                facts        TEXT NOT NULL,   -- JSON: numbers and names for the sentence on the page
                answer       TEXT,            -- kept | dismissed
                created_at   TEXT NOT NULL,
                UNIQUE (kind, key)
            );
            CREATE TABLE IF NOT EXISTS creative_claims (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                text        TEXT,            -- in words, or
                name        TEXT UNIQUE,     -- what was counted, as "kind:name"
                source      TEXT NOT NULL,   -- app | owner | manual (from what the owner wrote outside the app)
                answer      TEXT,            -- yes | no
                posts       TEXT NOT NULL,   -- JSON list
                created_at  TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS creative_techniques (
                name       TEXT PRIMARY KEY,   -- the shared names of core/creative/techniques.json
                what       TEXT NOT NULL,
                embedding  BLOB NOT NULL
            );
        """)
        # Which shared name a technique statement has: NULL not decided, '' none fits.
        for column in ("technique TEXT", "teaches INTEGER", "technique_by TEXT"):  # by: reader | app
            try:
                self._conn.execute(f"ALTER TABLE creative_statements ADD COLUMN {column}")
            except sqlite3.OperationalError:
                pass  # already there
        self._conn.commit()

        # Collections table
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS collections (
                id          TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                icon        TEXT DEFAULT '📁',
                post_ids    TEXT DEFAULT '[]',
                created_at  TEXT,
                updated_at  TEXT
            );
        """)
        self._conn.commit()
        # Seed default Watch Later if missing
        cur = self._conn.cursor()
        cur.execute("SELECT id FROM collections WHERE id = 'default_watch_later'")
        if cur.fetchone() is None:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO collections (id, name, icon, post_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                ('default_watch_later', 'Watch Later', 'time', '[]', now, now)
            )
            self._conn.commit()

        # Migration: normalize Watch Later icon to Ionicons-safe name
        try:
            self._conn.execute(
                "UPDATE collections SET icon = 'time' WHERE id = 'default_watch_later' AND (icon IS NULL OR icon = '' OR icon = '⏰' OR icon = 'clock')"
            )
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Seed the "iPhone" collection if missing — same permanent,
        # never-deletable-by-convention pattern as Watch Later above. Target
        # for shares that came in through serendipid-ios's Share Extension
        # offline queue (PendingShareStore/PendingShareSyncer): a post shared
        # straight from Instagram was never actually saved to a real
        # Instagram collection first, so there's no folder to assign it to
        # yet. `ensure_post_in_collection()` (scripts/import_saved_instagram.py)
        # is purely additive and never removes a shortcode from a collection
        # it's already in, so a later real Instagram export import that does
        # find this post in a real folder just adds that folder too — this
        # collection is never cleared out for a post, only ever gained more
        # siblings.
        cur.execute("SELECT id FROM collections WHERE id = 'iphone_shares'")
        if cur.fetchone() is None:
            now = datetime.utcnow().isoformat()
            self._conn.execute(
                "INSERT INTO collections (id, name, icon, post_ids, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                ('iphone_shares', 'iPhone', '📱', '[]', now, now)
            )
            self._conn.commit()

        # Boards — user-curated groupings of posts created by hand from
        # serendipid-web's /boards page. Deliberately a separate table from
        # `collections` above, not an extension of it: `collections` mirrors
        # Instagram's own saved-post folders (one row per imported folder,
        # auto-populated by scripts/import_saved_instagram(_by_collection).py)
        # and is never created or edited by a person, whereas `boards` are
        # made by hand and never touched by the import scripts. See
        # backend/CLAUDE.md's "Boards vs collections" section.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS boards (
                id          TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                icon        TEXT DEFAULT '🗂️',
                post_ids    TEXT DEFAULT '[]',
                created_at  TEXT,
                updated_at  TEXT
            );

            -- A second, optional grouping level nested under one board (e.g.
            -- a "Home renovation" board with "Kitchen" / "Bathroom"
            -- sub-collections underneath it). Same flat JSON-array post_ids
            -- shape as `boards`/`collections`, not a join table — membership
            -- here doesn't imply membership in the parent board's own
            -- post_ids, and vice versa; a post can be in the board directly,
            -- in one of its sub-collections, both, or neither.
            CREATE TABLE IF NOT EXISTS board_subcollections (
                id          TEXT PRIMARY KEY,
                board_id    TEXT NOT NULL,
                name        TEXT NOT NULL,
                icon        TEXT DEFAULT '📁',
                post_ids    TEXT DEFAULT '[]',
                created_at  TEXT,
                updated_at  TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_board_subcollections_board_id ON board_subcollections (board_id);
        """)
        self._conn.commit()

        # Deleted-log table — tracks when posts are soft-deleted so the
        # mobile app can sync deletions via /sync/deleted.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS deleted_log (
                shortcode   TEXT PRIMARY KEY,
                deleted_at  TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_deleted_log_at ON deleted_log (deleted_at);
        """)
        self._conn.commit()

        # eloquence_stash — force re-analysis (see hard_delete_post) removes
        # a post's whole row and lets the pipeline INSERT a brand-new one
        # (main.py short-circuits on a cached row via check_cache(), so
        # force-reanalysis can't just UPSERT over the existing row the way a
        # normal re-save does — the row genuinely has to be gone first for
        # the pipeline to actually redo the work). Eloquence scoring
        # (core/eloquence.py) is a separate, deliberately-decoupled batch
        # pass, not part of the live pipeline, so nothing would ever
        # re-populate is_eloquent/eloquence_rationale/is_tutorial after that
        # delete+reinsert — hard_delete_post stashes them here first, and
        # save_analysis() restores (and clears) the stash right after
        # inserting the fresh row, so a reanalysis never silently reverts an
        # eloquence score back to "unscored".
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS eloquence_stash (
                shortcode            TEXT PRIMARY KEY,
                is_eloquent          INTEGER,
                eloquence_rationale  TEXT,
                is_tutorial          INTEGER,
                stashed_at           TEXT
            );
        """)
        # Additive migration for the stash: carry the human approval flag
        # across a force re-analysis too, for the same reason as the verdict.
        try:
            self._conn.execute("ALTER TABLE eloquence_stash ADD COLUMN eloquence_reviewed INTEGER DEFAULT NULL")
        except sqlite3.OperationalError:
            pass
        self._conn.commit()

        # post_views — one row per qualifying view (video >=60% watched, non-video
        # open >=20s — see serendipid-web's useQualifyingView hook). Repeat views
        # across separate opens are NOT deduped: each open logs its own row, and
        # recency-weighted summation in the web recommendation engine
        # (serendipid-web/src/lib/recommendations.ts) is what turns "viewed many
        # times, recently" into a stronger signal than "viewed once" while still
        # letting old views decay away individually.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS post_views (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode   TEXT NOT NULL,
                viewed_at   TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_post_views_shortcode ON post_views (shortcode);
            CREATE INDEX IF NOT EXISTS idx_post_views_viewed_at ON post_views (viewed_at DESC);
        """)
        self._conn.commit()

        # Migration: client_env — 'dev' | 'prod', tags which build logged this
        # view so a local `next dev` session testing the UI never pollutes the
        # recommendation engine's real signal. Defaults to 'prod' so anything
        # that doesn't send an env (the iOS app, which has no dev/prod build
        # distinction, and any pre-migration row) counts as real usage.
        # get_view_history() only ever returns 'prod' rows — see there.
        try:
            self._conn.execute("ALTER TABLE post_views ADD COLUMN client_env TEXT DEFAULT 'prod'")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # recommendation_impressions — which posts the web Home rail showed, at
        # most one row per post per day per client_env. The recommendation
        # engine (serendipid-web/src/lib/recommendations.ts) demotes a post
        # that keeps being shown without being opened, so the rail moves on
        # instead of repeating the same picks. Same dev/prod tagging as
        # post_views. `surface` is which feed showed it ('home' rail or the
        # 'rediscovery' page) — each rotates on its own impressions.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS recommendation_impressions (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode   TEXT NOT NULL,
                shown_at    TEXT NOT NULL,
                client_env  TEXT DEFAULT 'prod',
                surface     TEXT DEFAULT 'home'
            );
            CREATE INDEX IF NOT EXISTS idx_rec_impressions_shortcode
                ON recommendation_impressions (shortcode, shown_at DESC);
        """)
        self._conn.commit()
        try:
            self._conn.execute("ALTER TABLE recommendation_impressions ADD COLUMN surface TEXT DEFAULT 'home'")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # embeddings — deduplicated cache of generated embedding vectors,
        # keyed by normalized (trimmed + lowercased) query text. Split out
        # from search_queries below (which used to store the embedding
        # inline on every row) so the same text's embedding is stored once no
        # matter how many times it's searched, and so search_queries — the
        # recommendation-history signal — can be wiped independently (e.g. to
        # clear out dev/test traffic) without losing the embedding cache that
        # GET /search/semantic and the chat RAG pipeline (core/rag.py) rely on
        # to skip redundant embedding-API calls. See get_cached_query_embedding.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS embeddings (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                text        TEXT NOT NULL,
                embedding   TEXT NOT NULL,
                created_at  TEXT
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_embeddings_text ON embeddings (text);
        """)
        self._conn.commit()

        # search_queries — one row per semantic-search query or chat question
        # *instance*, so the web app can build a rolling "interest vector"
        # (serendipid-web/src/lib/recommendations.ts) without re-embedding.
        # source distinguishes GET /search/semantic from chat. embedding_id
        # points at the shared vector in `embeddings` above — repeating the
        # same query text adds another row here (another usage instance, with
        # its own created_at for recency-weighting) but never another
        # `embeddings` row, so this table doubles as "how many times, and
        # when, each embedding has been used" for the recommendation engine.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS search_queries (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                query_text    TEXT,
                embedding_id  INTEGER REFERENCES embeddings (id),
                source        TEXT DEFAULT 'search',
                created_at    TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_search_queries_created_at ON search_queries (created_at DESC);
        """)
        self._conn.commit()

        # Migration: client_env — see the identical migration on post_views
        # above for the full rationale. Same default ('prod'), same
        # dev-traffic-never-pollutes-recommendations intent.
        try:
            self._conn.execute("ALTER TABLE search_queries ADD COLUMN client_env TEXT DEFAULT 'prod'")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Migration: embedding_id — pre-2026-08-22 databases predate this
        # column (CREATE TABLE IF NOT EXISTS above is a no-op once the table
        # already exists, so it never reaches existing databases). Added
        # before the index below and before the query_embedding-split
        # migration, both of which depend on it existing.
        try:
            self._conn.execute("ALTER TABLE search_queries ADD COLUMN embedding_id INTEGER REFERENCES embeddings (id)")
            self._conn.commit()
        except sqlite3.OperationalError:
            pass
        self._conn.execute("CREATE INDEX IF NOT EXISTS idx_search_queries_embedding_id ON search_queries (embedding_id)")
        self._conn.commit()

        # Migration: pre-2026-08-22 databases store the embedding inline in
        # search_queries.query_embedding. Split it out into `embeddings`
        # above (deduped by normalized text) and repoint each row at it via
        # embedding_id, then drop the now-redundant column. Guarded on that
        # column still existing so this only ever runs once per database.
        try:
            cols = [row[1] for row in self._conn.execute("PRAGMA table_info(search_queries)").fetchall()]
            if "query_embedding" in cols:
                rows = self._conn.execute(
                    "SELECT id, query_text, query_embedding FROM search_queries "
                    "WHERE query_embedding IS NOT NULL AND query_embedding != ''"
                ).fetchall()
                now = datetime.utcnow().isoformat()
                for row_id, query_text, emb_json in rows:
                    key = (query_text or "").strip().lower()
                    existing = self._conn.execute(
                        "SELECT id FROM embeddings WHERE text = ?", (key,)
                    ).fetchone()
                    if existing:
                        embedding_id = existing[0]
                    else:
                        cur = self._conn.execute(
                            "INSERT INTO embeddings (text, embedding, created_at) VALUES (?, ?, ?)",
                            (key, emb_json, now),
                        )
                        embedding_id = cur.lastrowid
                    self._conn.execute(
                        "UPDATE search_queries SET embedding_id = ? WHERE id = ?",
                        (embedding_id, row_id),
                    )
                self._conn.execute("ALTER TABLE search_queries DROP COLUMN query_embedding")
                self._conn.commit()
        except sqlite3.OperationalError:
            pass

        # Analysis changelog — queryable "what's new" history for the
        # analysis pipeline/taxonomy, keyed by ANALYSIS_VERSION. Mirrors the
        # comment block above CURRENT_ANALYSIS_VERSION so the history can be
        # served over the API instead of only living in source comments.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS analysis_changelog (
                version      INTEGER PRIMARY KEY,
                released_at  TEXT,
                title        TEXT,
                description  TEXT
            );
        """)
        self._conn.commit()
        self._seed_changelog()

        # RAG chatbot — persisted multi-turn conversations. sources is a
        # JSON-encoded array of {shortcode, similarity, title, url, username,
        # thumbnail} for the posts an assistant reply drew on (empty for user
        # messages).
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS chat_threads (
                id          TEXT PRIMARY KEY,
                title       TEXT,
                created_at  TEXT,
                updated_at  TEXT
            );
            CREATE TABLE IF NOT EXISTS chat_messages (
                id          TEXT PRIMARY KEY,
                thread_id   TEXT NOT NULL,
                role        TEXT NOT NULL,
                content     TEXT NOT NULL,
                sources     TEXT DEFAULT '[]',
                created_at  TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages (thread_id, created_at);
        """)
        self._conn.commit()

        # Study guides — persisted on-demand synthesis docs (serendipid-web's
        # /study-guides), generated from a user-picked set of posts (a
        # selection, search result, or theme/cluster) via one LLM call over
        # their stored content — see core/study_guide.py. v1 only: dedup of
        # repeated points across source posts happens implicitly inside that
        # single prompt, not via a separate claim-extraction/embedding
        # pipeline (see core/study_guide.py's module docstring for the
        # planned v2, already agreed with the user).
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS study_guides (
                id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                title                 TEXT,
                content               TEXT NOT NULL,
                shortcodes            TEXT NOT NULL,
                excluded_shortcodes   TEXT DEFAULT '[]',
                source_label          TEXT,
                created_at            TEXT
            );
        """)
        self._conn.commit()

        # study_guide_collections — one row per generation *request* (a
        # single selection/theme/cluster the user asked to synthesize), so
        # the frontend has one uniform thing to render ("every generation is
        # a collection you can expand") whether it produced one guide or
        # several. core/study_guide.py's generate_study_guide_pipeline()
        # populates a collection with more than one guide (role
        # 'full'/'merge'/'chunk' alongside the primary 'final' guide) once a
        # request exceeds MAX_STUDY_GUIDE_POSTS — both a whole-selection
        # pass and a chunked-then-merged pass are run and reconciled into
        # 'final', by explicit user request, and NONE of the intermediate
        # guides are deleted afterward; they're kept as siblings so the user
        # can inspect how the final guide was actually built.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS study_guide_collections (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                source_label  TEXT,
                created_at    TEXT
            );
        """)
        self._conn.commit()

        for stmt in (
            "ALTER TABLE study_guides ADD COLUMN collection_id INTEGER",
            "ALTER TABLE study_guides ADD COLUMN role TEXT DEFAULT 'final'",
            "ALTER TABLE study_guides ADD COLUMN position INTEGER DEFAULT 0",
            # The exact OpenAI model that generated this guide (e.g.
            # "gpt-5.6-luna") — core/study_guide.py pins a specific model
            # rather than letting the router pick, so this is worth
            # recording per-guide rather than just trusting whatever
            # STUDY_GUIDE_MODEL happens to be set to today.
            "ALTER TABLE study_guides ADD COLUMN model TEXT",
        ):
            try:
                self._conn.execute(stmt)
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

        # status/error/expected_guide_count: POST /study-guide (api.py) now
        # creates the collection row and returns immediately, running
        # core/study_guide.py's pipeline in a background thread that
        # persists each guide (db.create_study_guide()) the moment it's
        # generated rather than batching everything until the pipeline
        # finishes — so a crash/restart mid-generation only loses whatever
        # guide was actively in flight, not every guide already completed.
        # 'generating' -> 'complete' (all guides done) or 'failed' (error
        # set) in the normal case. A collection can also get stuck at
        # 'generating' forever if the whole backend process dies mid-run —
        # see the startup sweep right below, which relabels those
        # 'interrupted' so the UI doesn't lie about work that's not actually
        # still happening. expected_guide_count is computed synchronously,
        # cheaply, before the background thread starts (see
        # core/study_guide.py's expected_guide_count()) so the frontend can
        # show real progress ("3 of 7") instead of just a spinner.
        for stmt in (
            "ALTER TABLE study_guide_collections ADD COLUMN status TEXT DEFAULT 'complete'",
            "ALTER TABLE study_guide_collections ADD COLUMN error TEXT",
            "ALTER TABLE study_guide_collections ADD COLUMN expected_guide_count INTEGER",
            # Retired on arrival — a machine-readable "what kind of thing is
            # this" tag, meant to drive serendipid-web's /study-guides
            # corkboard coloring, turned out to be pure redundancy with
            # source_label (every writer that would set this also stamps a
            # label with a recognizable prefix — "Board: ...", "Search: ...",
            # etc. — so it never carried information the label didn't;
            # serendipid-web parses that prefix directly instead, see
            # src/lib/studyGuideSource.ts). Column kept, never populated or
            # read anywhere (this codebase's migrations are additive-only,
            # same treatment as analyses.saved_order above).
            "ALTER TABLE study_guide_collections ADD COLUMN source_type TEXT",
            # Stamped by POST /study-guide-collections/{id}/opened, fired
            # from serendipid-web's /study-guides/[id] page every time it's
            # actually opened (not on generation) — see reels_study_guide
            # below for why this lives on the collection.
            "ALTER TABLE study_guide_collections ADD COLUMN last_opened_at TEXT",
        ):
            try:
                self._conn.execute(stmt)
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

        # reels_study_guide — many-to-many link between a post and the study
        # guide *collection* (not an individual final/full/merge/chunk
        # guide row — those all draw from ~the same request-level shortcode
        # set, and double/triple-counting one collection's reels across its
        # sibling guides would overweight exactly the requests that needed
        # chunking) it was used to generate. This is a deliberately weaker,
        # separate signal from post_views for the Home recommendation engine
        # (serendipid-web/src/lib/recommendations.ts): choosing a reel as
        # study-guide source material means you cared about its *topic*
        # enough to synthesize it, even if you never actually watched it
        # again through this UI — it must never be logged as a post_views
        # row, which is reserved for an actual qualifying view. One row per
        # (shortcode, collection) is inserted synchronously in POST
        # /study-guide, from the original request's shortcode list — not
        # per generated guide, and not from the background pipeline thread.
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS reels_study_guide (
                id             INTEGER PRIMARY KEY AUTOINCREMENT,
                shortcode      TEXT NOT NULL,
                collection_id  INTEGER NOT NULL,
                created_at     TEXT,
                client_env     TEXT DEFAULT 'prod'
            );
            CREATE INDEX IF NOT EXISTS idx_reels_study_guide_shortcode ON reels_study_guide (shortcode);
            CREATE INDEX IF NOT EXISTS idx_reels_study_guide_collection_id ON reels_study_guide (collection_id);
        """)
        self._conn.commit()

        # follower_snapshots / follower_snapshot_entries — point-in-time
        # copies of the Instagram "Followers and following" export
        # (followers_N.json / following.json), kept so a newer export can be
        # diffed against an older one to see who unfollowed. Unrelated to
        # posts; read and written only by core/followers.py. kind is
        # 'followers' or 'following'; taken_at is when the export was made
        # (best guess: the file's last-modified time, editable on upload).
        self._conn.executescript("""
            CREATE TABLE IF NOT EXISTS follower_snapshots (
                id           INTEGER PRIMARY KEY AUTOINCREMENT,
                kind         TEXT NOT NULL,
                taken_at     TEXT NOT NULL,
                uploaded_at  TEXT NOT NULL,
                source_files TEXT,
                count        INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS follower_snapshot_entries (
                snapshot_id  INTEGER NOT NULL REFERENCES follower_snapshots(id) ON DELETE CASCADE,
                username     TEXT NOT NULL,
                href         TEXT,
                followed_at  INTEGER,
                PRIMARY KEY (snapshot_id, username)
            );
        """)
        self._conn.commit()

        # (The "study guide still 'generating' → 'interrupted'" sweep is
        # data, not schema: it lives in run_startup_maintenance() below.)

        self._create_sort_indexes()

    def _create_sort_indexes(self):
        """Indexes for the feed's non-default sorts and for /sync.

        Each `analyses` row carries a base64 thumbnail and a ~30 KB JSON
        embedding, so a query that has to visit every row to sort it reads
        the whole table's overflow pages. These let "sort by importance /
        save date / post date" walk an index in the right order and stop
        after one page, and let /sync find changed rows directly. The
        expressions match get_recent_light()'s ORDER BY clauses exactly —
        SQLite only uses an expression index for an identical expression.
        Called at the end of _create_tables(), after the columns exist."""
        for statement in (
            "CREATE INDEX IF NOT EXISTS idx_analyses_updated_at ON analyses (updated_at)",
            "CREATE INDEX IF NOT EXISTS idx_analyses_sort_importance "
            "ON analyses ((importance IS NULL), importance DESC, analyzed_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_analyses_sort_date_saved "
            "ON analyses ((date_saved IS NULL), date_saved ASC, analyzed_at ASC)",
            "CREATE INDEX IF NOT EXISTS idx_analyses_sort_post_date "
            "ON analyses ((post_date IS NULL), post_date ASC, analyzed_at ASC)",
        ):
            try:
                self._conn.execute(statement)
            except sqlite3.OperationalError as e:
                print(f"[WARNING]  Could not create index: {e}")
        self._conn.commit()

    @_write
    def run_startup_maintenance(self):
        """Data fixes that are only correct once per SERVER start. Called by
        api.py's lifespan handler and nowhere else.

        These used to sit in _create_tables(), which every process runs on
        its first get_db() — including each main.py analysis subprocess and
        every script. So a study guide that was still generating got
        relabelled 'interrupted' the moment any reel finished downloading,
        and each subprocess rescanned `analyses` for the version restamp.
        _create_tables() is schema-only now."""
        if not self.is_connected():
            return
        with self._write_lock:
            # Version 9 only affects posts whose transcript exceeded
            # PRE_V9_TRANSCRIPT_PROMPT_CAP — restamp every other version-8
            # post so it doesn't show up in needs_review for a gap it never
            # had. Idempotent: a version-8 row with a short transcript is
            # unaffected whenever it appears (including one restored from a
            # backup).
            try:
                self._conn.execute(
                    "UPDATE analyses SET analysis_version = 9 "
                    "WHERE analysis_version = 8 AND length(coalesce(audio_transcription, '')) <= ?",
                    (PRE_V9_TRANSCRIPT_PROMPT_CAP,),
                )
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

            # Ratings made before analyses.rated_at existed have no date;
            # give them one so they fade like any other. Idempotent — only
            # rated rows that still lack a date (also one restored from an
            # older backup).
            try:
                self._conn.execute(
                    "UPDATE analyses SET rated_at = ? WHERE rated_at IS NULL "
                    "AND (enjoyment_rating IS NOT NULL OR perceived_importance_rating IS NOT NULL)",
                    (LEGACY_RATING_DATE,),
                )
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

            # Importance scores saved before importance_source existed all came
            # from a model (which one wasn't recorded). Idempotent.
            try:
                self._conn.execute(
                    "UPDATE analyses SET importance_source = 'ai', ai_importance = importance "
                    "WHERE importance IS NOT NULL AND importance_source IS NULL"
                )
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

            # Any collection still marked 'generating' belonged to a
            # background thread that died with the previous server process —
            # it is definitely not still running (this codebase has no
            # cross-restart job resumption for this pipeline, unlike the
            # OpenAI-Batch-API-backed pipelines elsewhere in this file).
            # Relabel rather than delete: whatever guides it already saved
            # via on_guide before the process died are real, valid, and kept.
            try:
                self._conn.execute(
                    "UPDATE study_guide_collections SET status = 'interrupted' WHERE status = 'generating'"
                )
                self._conn.commit()
            except sqlite3.OperationalError:
                pass

    @_write
    def _seed_changelog(self):
        """Seed analysis_changelog with the known version history. Uses
        INSERT OR IGNORE so re-running on an existing DB is a no-op, and new
        versions can just be appended here going forward."""
        entries = [
            (0, None, "Original single-choice taxonomy",
             "Baseline pipeline, predating the analysis_version column itself "
             "(existing rows default to this version). Category was a single "
             "plain-string value, auto-picked by keyword-count scoring from a "
             "fixed 10-item set: product, places, software, book, tv shows, "
             "fitness, film, event, food, other. No language detection; no "
             "permanent media storage (downloads stayed in temp/)."),
            (1, "2026-08-08", "Multi-label category taxonomy overhaul",
             "Replaced the old rigid 9-category forced single-choice system "
             "with a multi-label taxonomy of ~20 categories — a post can now "
             "genuinely belong to more than one category."),
            (2, "2026-08-08", "Content language detection",
             "Added content language detection (English/German/Italian/"
             "Spanish/other/no dialogue), derived from audio transcription + "
             "on-screen text — explicitly not from the post caption, which is "
             "unreliable."),
            (3, "2026-08-08", "Permanent media storage",
             "Post media (video/audio/thumbnail) is now relocated to permanent "
             "storage under media/<shortcode>/ instead of being left in temp/. "
             "Posts stamped below this version have no media_files recorded — "
             "their original download still sits in temp/ (or is gone) and "
             "needs a migration pass before a \"watch original video\" screen "
             "can use them."),
            (4, "2026-08-09", "Conspiracy/surveillance and lifestyle categories",
             "Added 4 categories for content the taxonomy didn't cover: "
             "\"surveillance, psyops & government conspiracy\", \"lifestyle & "
             "clean living\", \"ai ethics & tech skepticism\", \"environment & "
             "sustainability\"."),
            (5, "2026-08-09", "Fashion, beauty and lifestyle categories",
             "Added 7 categories for personal/lifestyle content the taxonomy "
             "didn't cover: \"fashion & style\", \"beauty & skincare\", "
             "\"money & finance\", \"home & interior design\", "
             "\"relationships & dating\", \"pets & animals\", \"career & "
             "productivity\"."),
            (6, "2026-08-09", "Importance scoring",
             "Added a 1-5 importance score rating how much lasting/reusable "
             "value a post has, judged on depth of payload (a fully-explained "
             "technique or a genuinely developed idea) rather than topic or "
             "format — a meme can score high if real insight can be drawn "
             "from it, and a \"serious\"-sounding post can score low if it "
             "only shows off or namedrops. Posts stamped below this version "
             "have no score yet; run scripts/score_importance.py to backfill "
             "them from already-stored data without a full re-analysis."),
            (7, "2026-08-09", "Caption/media mismatch detection",
             "Some accounts pair a caption about one topic with an unrelated "
             "\"hook\" video purely to farm reach (e.g. a caption about a "
             "celebrity event on a video that actually shows an unrelated "
             "screenshot). The summary prompt now explicitly classifies the "
             "caption against the visual/audio/text analysis as CONSISTENT, "
             "GENUINE MISMATCH, or UNCLEAR before writing anything — a short "
             "or generic clip with the real info in the caption (very common "
             "and legitimate) is UNCLEAR/CONSISTENT and still trusts the "
             "caption normally; only media that affirmatively shows a "
             "different, specific, self-contained subject counts as a "
             "mismatch. On a genuine mismatch the summary now states the "
             "discrepancy instead of silently building the title/tags from "
             "an unrelated caption. Posts stamped below this version may "
             "have a title/summary built from a mismatched caption with no "
             "indication of the mismatch; fixing them needs a full "
             "re-analysis (re-download + re-run), not a cheap backfill."),
            (8, "2026-08-10", "Importance scoring fix",
             "Importance is now scored in its own dedicated LLM call (see "
             "core/importance.py) instead of being one field in the combined "
             "title/summary/tags/... prompt, and that call is pinned to "
             "OpenAI GPT-4.1 specifically instead of whichever provider the "
             "latency-ranked router happened to answer fastest. The rubric "
             "also gained an explicit guard against charged political/"
             "emotional vocabulary reading as depth — a real miss where a "
             "meme that only named a political irony scored higher than a "
             "video that actually explained a law's mechanism prompted this "
             "change. Posts stamped below this version have importance "
             "scores from the old, demonstrably inconsistent method; run "
             "`python scripts/score_importance.py --force` to re-score "
             "every post (not just unscored ones) without a full "
             "re-analysis."),
            (9, "2026-10-30", "Full transcripts in summaries",
             "The summary prompt only passed the first 400 characters of the "
             "audio transcript to the model, so reels with a lot of speech "
             "(lists, tutorials, \"N types of...\" videos) got summaries, "
             "titles and tags built from speech cut off mid-sentence — the "
             "full transcript was always stored, only the prompt truncated "
             "it. Now 3000 characters. Only posts whose transcript was "
             "actually longer than 400 characters are flagged; rescanning "
             "them rebuilds the summary from the stored transcript and "
             "re-scores importance (the old score was judged from the "
             "truncated summary); boards and ratings are kept."),
        ]
        for version, released_at, title, description in entries:
            try:
                self._conn.execute(
                    "INSERT OR IGNORE INTO analysis_changelog (version, released_at, title, description) VALUES (?, ?, ?, ?)",
                    (version, released_at, title, description)
                )
            except sqlite3.OperationalError:
                pass
        self._conn.commit()

    def get_changelog(self) -> list:
        """Return the analysis pipeline/taxonomy changelog, newest version first."""
        cur = self._conn.cursor()
        cur.execute("SELECT version, released_at, title, description FROM analysis_changelog ORDER BY version DESC")
        return [dict(row) for row in cur.fetchall()]
