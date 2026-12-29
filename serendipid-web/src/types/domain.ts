// Shapes mirror backend/api.py's /export and /search/semantic responses exactly
// (backend/core/database.py's analyses table + _row_to_dict/_collection_row_to_dict).

export interface Post {
  shortcode: string;
  url: string;
  username: string;
  content_type: string;
  analyzed_at: string | null;
  /** When the analyzers last ran in full against the current prompts. Null until a first analysis or a complete rescan under the backend version that added it. */
  analyzers_current_at?: string | null;
  /** 1 when the vision step failed for at least one of this post's files, so its visual analysis is missing or partial. Cleared by a successful rescan. */
  visual_failed?: number;
  updated_at: string | null;
  post_date: string | null;
  // The real date this post was saved to Instagram — distinct from
  // post_date above (the content's own publish date). Backfilled once for
  // pre-existing posts from saved_posts.json (backend's
  // scripts/backfill_date_saved.py), set going forward by the import
  // scripts at analysis time. null for posts saved individually (not via
  // that import flow) or not found in the lookup file at the time.
  date_saved: string | null;
  likes: number | null;
  // 1-5 rating of lasting/reusable value (backend/core/importance.py) — null
  // for posts saved before this feature existed or unscored so far.
  // This is the score in effect: the user's own when importance_source is
  // "manual" (ImportanceEditor.tsx), otherwise the model's.
  importance: number | null;
  // Absent from a backend that predates them.
  importance_source?: "ai" | "manual" | null;
  // The model's own score, kept while a manual one is in effect, and the id
  // of the model that gave it (null for scores made before it was recorded).
  ai_importance?: number | null;
  importance_model?: string | null;
  // The model's justification for the importance score above (now a
  // mandatory part of its response, not optional) — null for posts scored
  // before this was tracked, or where importance itself is null.
  importance_reason: string | null;
  thumbnail: string | null;
  title: string | null;
  summary: string | null;
  // Raw Instagram post caption as written by the creator (scraped at
  // analysis time from media/{shortcode}/info.txt) — distinct from the
  // AI-generated `summary` above. Empty/null for non-Instagram posts, posts
  // with no caption, or posts saved before this was tracked.
  caption: string | null;
  tags: string[];
  music: string | null;
  // A post can genuinely belong to 1-3 categories (backend/core/categories.py's
  // ~30-label taxonomy) — stored as a JSON array server-side, same pattern as
  // `tags`. Never a plain string anymore, even for single-category posts.
  category: string[];
  // Content language(s) actually spoken/shown on-screen (backend/core/languages.py)
  // — a separate axis from category, same JSON-array storage pattern. Usually
  // one entry, occasionally two for genuinely bilingual content.
  language: string[];
  visual_analysis: string | null;
  audio_transcription: string | null;
  text_analysis: string | null;
  is_hidden: number;
  // 1 for a post in a sensitive Instagram folder (backend/core/sensitive.py).
  // Only ever present when the backend runs with --show-sensitive (otherwise
  // these posts aren't served at all); such posts must never be used by
  // recommendations or "Related" suggestions.
  is_sensitive?: number;
  source_hashtags: string[];
  // Filenames/paths for the permanently-stored original media (backend/core/
  // media_store.py). Carousels use numbered entries ("1.mp4", "2.jpg", ...)
  // instead of "video.mp4"/"thumbnail.jpg". Empty arrays mean nothing was
  // downloaded for this post (content_type === "instagram" with no .mp4 here
  // is the "missing video, needs re-fetch" case — see lib/media.ts).
  media_files: string[];
  // Same list as media_files, already relative paths ("/media/{shortcode}/...").
  // Resolved to absolute URLs server-side (see lib/posts.ts toDisplayPost) —
  // the /media mount has no auth dependency, same as /static.
  media_urls: string[];
  // analysis_version / needs_review: added when the category taxonomy was
  // overhauled (backend/core/database.py CURRENT_ANALYSIS_VERSION). A post
  // whose analysis_version is behind the current pipeline version is flagged
  // needs_review so the UI can surface it and offer to re-run or dismiss.
  analysis_version: number;
  needs_review: boolean;
  // No `embedding`: the web app fetches /export with include_embeddings=false
  // and gets the vectors separately (see EmbeddingIndex below).
  // Netflix-style tri-state manual ratings — null (default) | 'liked' | 'loved'.
  // Distinct from the AI-scored `importance` above: these are the user's own
  // subjective judgment, fed into the Home recommendation engine
  // (src/lib/recommendations.ts) alongside implicit view/search signals.
  enjoyment_rating: RatingTier;
  perceived_importance_rating: RatingTier;
  // When either rating was last set. Null for an unrated post; absent from a
  // backend that predates the column (the engine then doesn't fade it).
  rated_at?: string | null;
  // Manual "come back to this" flag (serendipid-web's /boards pages) — false
  // by default. Distinct from every AI-scored signal above: it's a plain
  // user override that replaces the "already seen" (view-history-derived)
  // white thumbnail overlay with a pink one + label, so a post the user has
  // watched but still wants to revisit doesn't visually read as "done."
  should_revisit: boolean;
  // AI-judged oratory eloquence of audio_transcription (backend/core/
  // eloquence.py) — null for posts not yet scored (distinct from 0/"scored
  // not eloquent"). is_tutorial marks whether an eloquent post is delivered
  // as a tutorial/how-to vs. a speech/commentary; null when is_eloquent
  // itself is null, or if the model didn't return a parseable TUTORIAL field.
  is_eloquent: 0 | 1 | null;
  is_tutorial: 0 | 1 | null;
  eloquence_rationale: string | null;
  // Human confirmation of an eloquent verdict from /eloquent's per-card
  // Approve button (backend POST /eloquence/approve) — 1 once approved,
  // null otherwise. Lets a fresh scoring run's new arrivals be told apart
  // from posts already reviewed (the "Unreviewed" filter). Cleared by a
  // "not eloquent" override.
  eloquence_reviewed: 0 | 1 | null;
  // 1 when the user marked the post as neither eloquent nor not eloquent
  // (backend POST /eloquence/ignore); is_eloquent is then null for good.
  eloquence_ignored?: 1 | null;
}

export type ImportanceFields = Pick<Post, "importance" | "importance_source" | "ai_importance">;

export type RatingTier = "liked" | "loved" | null;

// Post shape safe to send to the browser. Post itself is safe now that /export
// is fetched without embeddings; kept as its own name so client-facing code
// keeps saying which shape it means.
export type ClientPost = Post & {
  // What a card recommends ("Movie", "Book"), set only on /creativity.
  shelf_label?: string;
};

// GET /creative/shelves: the posts shown on /creativity's Style and
// Recommendations tabs (backend/core/creative/shelves.py).
export type Shelf = "style" | "recommendation";
export type RecommendationKind = "movie" | "show" | "anime" | "other";
// The tabs of the page; see tabFor() in src/lib/shelves.ts.
export type RecommendationTab = RecommendationKind | "video" | "substack" | "book";

export interface ShelfEntry {
  shortcode: string;
  shelf: Shelf;
  // Recommendations only.
  kind: RecommendationKind | null;
  // What an "other" recommendation is: "book", "game", "music", ...
  medium: string | null;
}

export interface ShelvesResponse {
  success: boolean;
  shelves: ShelfEntry[];
  // Posts the backend has not sorted yet.
  unsorted: number;
  sorting: boolean;
  // Why the last sort failed, null if it didn't.
  error: string | null;
}

// The Library of the Creativity section (backend/core/creative/look.py makes
// the records, backend/routes/creative.py serves them).
export type CreativeRole = "work" | "process" | "tutorial" | "tool_or_resource" | "theory" | "other";
export type CreativeJobState = "waiting" | "sending" | "sent" | "failed";
// How the model knows a statement. "inferred" is its own reading, "known" is
// general knowledge that the post itself does not show.
export type CreativeBasis = "seen" | "read" | "said" | "measured" | "inferred" | "known";
export type CreativeStatementKind =
  | "one_line"
  | "claim"
  | "mood"
  | "style"
  | "theme"
  | "technique"
  | "step"
  | "need"
  | "item"
  | "offer";
export type CreativeLookKind = "moods" | "styles" | "themes";

export interface CreativePlace {
  // Seconds into the video.
  t?: number[];
  // Slide numbers, from 1.
  slide?: number[];
  quote?: string;
  // Which measurement, e.g. "shots.median_s".
  measure?: string;
}

interface CreativeEvidence {
  basis: CreativeBasis;
  where: CreativePlace;
}

export interface CreativeRecord {
  role: CreativeRole;
  one_line: string;
  disciplines: string[];
  claims: (CreativeEvidence & { aspect: string; claim: string })[];
  // Missing in records made before the analysis asked for it.
  look_and_feel?: Record<CreativeLookKind, (CreativeEvidence & { name: string; shown_by: string })[]>;
  techniques: (CreativeEvidence & { name: string; evidence: string })[];
  how_to_make: {
    steps: (CreativeEvidence & { step: string })[];
    needs: (CreativeEvidence & { item: string })[];
    unknown: string[];
  };
  items: (CreativeEvidence & { name: string; what: string })[];
  offers: (CreativeEvidence & { slot: string; gives: string; plain_default: string })[];
  not_assessable: string[];
}

interface CreativeLook {
  palette: { hex: string; share: number }[];
  lightness_mean: number;
  saturation_mean: number;
  near_monochrome: boolean;
}

export interface CreativeMeasurements {
  kind: "video" | "images";
  // Videos.
  duration_s?: number;
  shots?: { count: number; median_s: number; shortest_s: number; longest_s: number };
  camera?: { seconds_by_label: Record<string, number>; shots_measured: number; shots_weak: number };
  look?: CreativeLook;
  // Pictures.
  count?: number;
  look_all?: CreativeLook;
}

export interface CreativeLibraryEntry {
  shortcode: string;
  // Null, and no disciplines, until the post was analysed.
  role: CreativeRole | null;
  disciplines: string[];
  // Names only, without those marked as wrong.
  looks: Record<CreativeLookKind, string[]>;
  // Shared names, see CreativeTechniqueGroup. Missing when the backend is older than this app.
  techniques?: string[];
  // Marked by the owner, never by code.
  reference: boolean;
  one_line: string | null;
  job: CreativeJobState | null;
  error: string | null;
}

export interface CreativeStatus {
  total: number;
  analysed: number;
  waiting: number;
  sent: number;
  failed: number;
  working: boolean;
  // Why the analysis stopped early: "limit" or a message.
  problem: string | null;
  // Posts nobody decided about yet.
  undecided: number;
  sorting: boolean;
  sort_error: string | null;
  // Whether there is an analysis made by hand to show.
  manual: boolean;
  spent_usd: number;
  reserved_usd: number;
  limit_usd: number;
  // What analysing one post costs on average.
  look_usd: number;
}

export interface CreativeMatch {
  kind: CreativeStatementKind;
  text: string;
  basis: CreativeBasis | null;
  place: CreativePlace;
}

export interface CreativePost {
  shortcode: string;
  // Null when nobody decided yet whether the post belongs to the section.
  in_scope: boolean | null;
  reference: boolean;
  job: CreativeJobState | null;
  error: string | null;
  record: CreativeRecord | null;
  measured: CreativeMeasurements | null;
  model: string | null;
  created_at: string | null;
  // Statements the owner marked as wrong.
  wrong: { kind: CreativeStatementKind; text: string }[];
  // Technique statements ("name: evidence") that have a shared name: how many posts
  // share it, this one included, and up to three other posts that teach it.
  // Missing when the backend is older than this app.
  techniques?: { text: string; name: string; posts: number; teachers: string[] }[];
}

// The same technique under one name across the Library.
export interface CreativeTechniqueGroup {
  group: string;
  techniques: { name: string; what: string; posts: number; taught: number }[];
}

// An idea of the analysis made by hand. A line comes from a post, or is "NEW" or "KNOWN".
export interface ManualIdea {
  id: string;
  title: string;
  start: string;
  idea: string;
  lines: { slot: string; text: string; from: string }[];
  limit: string;
  first_hour: string;
  needs: string;
  method: string;
  // The owner's order among the ideas for the same post, 1 is best.
  rank: number | null;
  would_start: boolean | null;
}

export interface ManualPair {
  start: string;
  other: string;
  kind: "idea_partner" | "tutorial_for";
  need: string;
  effect: string | null;
  judged: string | null;
}

export interface ManualGroup {
  id: string;
  title: string;
  verdict: string;
  project: string | null;
  why: string;
  made_by: string;
  posts: { shortcode: string; slot: string; gives: string }[];
}

interface ManualLinks {
  ideas: ManualIdea[];
  pairs: ManualPair[];
  groups: ManualGroup[];
}

export interface ManualOverview extends ManualLinks {
  posts: { shortcode: string; role: CreativeRole; one_line: string; disciplines: string[]; researched: boolean }[];
  // Statements checked against the frames, per verdict.
  checks: Partial<Record<"correct" | "partly" | "wrong" | "cannot_tell", number>>;
}

export interface ManualResearch {
  short_answer: string;
  maker_says: { what: string; quote: string }[];
  material: { what: string; how_many: string; kind_and_style: string }[];
  steps: {
    do: string;
    settings: string | null;
    status: "confirmed_by_maker" | "documented_method" | "proposed_reproduction";
    sources: (number | string)[];
  }[];
  small_version: string;
  full_version: string;
  not_settled: string[];
  sources: { id: number | string; url: string; title: string; publisher: string | null }[];
}

export interface ManualPost extends ManualLinks {
  shortcode: string;
  record: CreativeRecord;
  research: ManualResearch | null;
  // What the owner wrote about the post.
  note: string | null;
}

// A project idea. A line comes from a post, or is "NEW", "KNOWN" or, when the
// post was hidden since, "HIDDEN".
export interface CreativeIdea {
  title: string;
  idea: string;
  lines: { slot: string; text: string; source: string }[];
  limit: string;
  first_hour: string;
  needs: string;
  // Missing in ideas made by hand.
  steps?: string[];
  other_way?: string;
  risk?: string;
  help?: { post: string; teaches: string }[];
  left_out?: { post: string; why: string }[];
  // Posts the app brought in itself.
  added?: string[];
}

export interface CreativeWish {
  posts: { shortcode: string; want: string }[];
  brief: string;
  limit: string;
}

export interface CreativeRound {
  id: number;
  state: "working" | "done" | "failed";
  // `change` when one idea of another round was rewritten.
  request: CreativeWish & { change?: { round: number; text: string; title: string } };
  ideas: (CreativeIdea & { project_id: number | null })[];
  error: string | null;
  model: string;
  created_at: string;
}

export interface CreativeRounds {
  rounds: CreativeRound[];
  // What the owner told the app about themselves.
  about: string;
  // What one round costs on average.
  ideas_usd: number;
  // Of the rounds from one post: how many there were, in how many the owner kept the idea that
  // adds a post of the app's choice, and whether that idea is still written. Missing when the backend is older.
  mixed?: { rounds: number; kept: number; on: boolean };
}

// "maker" and "documented" have a source that a second model checked; "proposed" is a suggestion.
export type CreativeResearchStatus = "maker" | "documented" | "proposed";

interface CreativeSource {
  // Empty without a source; "POST" for the post's own caption or transcript.
  url: string;
  quote: string;
}

// What was found out on the web about how a post was made, or for a project (backend/core/creative/research.py).
export interface CreativeResearchAnswer {
  short_answer: string;
  looked_for_maker: string;
  maker_says: (CreativeSource & { what: string })[];
  steps: (CreativeSource & { do: string; settings: string; gives: string; tip: string; status: CreativeResearchStatus })[];
  needs: { what: string; how_many: string; kind: string; basis: "counted" | "estimate" }[];
  other_ways: (CreativeSource & { way: string; when_better: string; price: "free" | "paid" | "unknown" })[];
  small_version: string;
  hard_parts: string[];
  not_settled: string[];
  sources: { url: string; title: string }[];
}

export interface CreativeResearch {
  id: number;
  question: string;
  // "unchecked": paid for and saved, but the second check did not finish.
  state: "working" | "unchecked" | "done" | "failed";
  // "manual": researched outside the app.
  source: "app" | "manual";
  // Only when done.
  answer: CreativeResearchAnswer | null;
  error: string | null;
  model: string;
  usd: number;
  created_at: string;
}

export interface CreativeResearchList {
  research: CreativeResearch[];
  // What one more costs, and whether that was measured or is an estimate.
  usd: number;
  usd_measured: boolean;
}

// "Found for you" (backend/core/creative/found.py). `facts` depends on the kind.
export interface CreativeFind {
  id: number;
  kind: "teaches" | "across" | "forgotten" | "rising";
  technique: string | null;
  posts: string[];
  facts: {
    works?: number;
    crafts?: string[];
    // Whether the post it goes with is one the owner likes, or only saved lately.
    liked?: boolean;
    // When the forgotten post was saved and what it shares with the other.
    saved?: string;
    shared?: string[];
    // Posts that use a technique among those saved lately, and before that.
    lately?: number;
    of?: number;
    before?: number;
    of_before?: number;
  };
  answer: "kept" | "dismissed" | null;
  created_at: string;
}

export interface CreativeFinds {
  week: CreativeFind[];
  // Kept in earlier weeks.
  kept: CreativeFind[];
  since: string | null;
}

// One thing the owner seems to like (backend/core/creative/taste.py).
export interface CreativeClaim {
  // Null while it is only counted: answering it saves it.
  id: number | null;
  text: string | null;
  // What was counted, as "kind:name".
  name: string | null;
  // "manual": from what the owner wrote outside the app.
  source: "app" | "owner" | "manual";
  answer: "yes" | "no" | null;
  posts: string[];
  against: string[];
  // Of counted claims: liked posts, posts of the Library that have it, posts of the Library.
  liked?: number;
  library?: number;
  of?: number;
}

export interface CreativeTaste {
  claims: CreativeClaim[];
  use_boards: boolean;
  // Posts the owner clearly likes, and how many are needed before anything is counted.
  liked: number;
  needed: number;
}

export type CreativeProjectStatus = "idea" | "doing" | "done" | "dropped";

export interface CreativeProject {
  id: number;
  title: string;
  status: CreativeProjectStatus;
  // "manual": from the trial made by hand, before the app wrote ideas.
  source: "app" | "manual";
  idea: CreativeIdea;
  notes: string;
  board_id: string | null;
  round_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface CreativeSpend {
  spend: { month: string; what: "look" | "sort" | "frames" | "index" | "names" | "ideas" | "research" | "lost"; model: string; calls: number; usd: number }[];
  spent_usd: number;
  reserved_usd: number;
  limit_usd: number;
}

export interface Collection {
  id: string;
  name: string;
  icon: string | null;
  post_ids: string[];
  created_at: string;
  updated_at: string;
}

// A grouping nested under one Board (e.g. a "Home renovation" board with
// "Kitchen" / "Bathroom" sub-collections underneath it). Its post_ids is
// independent of the parent board's own post_ids — see Board below.
export interface BoardSubcollection {
  id: string;
  board_id: string;
  name: string;
  icon: string | null;
  post_ids: string[];
  created_at: string;
  updated_at: string;
}

// A user-curated grouping of posts, created by hand from this app's /boards
// page — distinct from Collection above, which mirrors an imported
// Instagram saved-post folder and is never created here (see
// backend/CLAUDE.md's "Boards vs collections"). A board can optionally nest
// sub-collections for a second grouping level within one theme; a post's
// membership in a sub-collection does not imply membership in the parent
// board's own post_ids, and vice versa.
export interface Board {
  id: string;
  name: string;
  icon: string | null;
  post_ids: string[];
  created_at: string;
  updated_at: string;
  subcollections: BoardSubcollection[];
}

export interface BoardsResponse {
  success: boolean;
  data: Board[];
}

export interface BoardResponse {
  success: boolean;
  data: Board;
}

// Mirrors backend's import_jobs table — a background run of
// scripts/import_saved_instagram.py (or its _by_collection sibling),
// kicked off from /import. See backend/api.py's /instagram-export/* routes.
export interface ImportJob {
  id: string;
  mode: "regular" | "by_collection";
  priority_folder: string | null;
  reverse_collections: 0 | 1;
  export_filename: string | null;
  status: "running" | "complete" | "failed";
  log_tail: string;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

// Structured response from POST /instagram-export/preview.
export interface InstagramExportPreview {
  categories: { name: string; count: number }[];
  total_raw_entries: number;
  total_unique_posts: number;
  // Present only when an all-posts (save-date lookup) file was also
  // uploaded at preview time — how many of total_unique_posts already have
  // a known real save date in it.
  posts_with_known_date?: number;
  // How much of the export is new work. Already-saved posts are skipped and
  // deleted ones are never re-imported, so posts_to_import is the number the
  // import job actually downloads and analyzes. Optional: absent from a
  // backend that predates these fields.
  posts_already_saved?: number;
  posts_deleted?: number;
  posts_to_import?: number;
  // The backend config's priority_folder (core/app_config.py) — preselected
  // in the priority-folder dropdown when the export contains it.
  default_priority_folder?: string | null;
}

export interface ExportPayload {
  version: string;
  exported_at: string;
  posts: Post[];
  collections: Collection[];
  stats: Record<string, unknown>;
  // Set because we request include_embeddings=false — changes whenever any
  // post's embedding does. Matches EmbeddingIndex.fingerprint when that index
  // was fetched against this same export.
  embeddings_fingerprint?: string;
}

// Decoded GET /embeddings (backend/api.py's binary float32 blob): every
// post's vector, L2-normalized, keyed by shortcode. Server-only — like the
// old inline Post.embedding, never sent to the browser.
export interface EmbeddingIndex {
  fingerprint: string;
  vectors: Map<string, Float32Array>;
}

// Mirrors backend/api.py's GET /changelog (backend/core/database.py's
// analysis_changelog table) — newest version first. Used to turn a post's
// bare `analysis_version` into a human-readable "N versions behind" and to
// list what changed since it was analyzed.
export interface ChangelogEntry {
  version: number;
  released_at: string | null;
  title: string;
  description: string;
}

export interface ChangelogResponse {
  success: boolean;
  current_version: number | null;
  history: ChangelogEntry[];
}

// Mirrors backend/api.py's GET /eloquence/overrides (backend/core/database.py's
// eloquence_overrides table) — an audit log of manual "mark as not eloquent"
// corrections made from /eloquent, keeping the AI's original verdict/rationale
// so it can be reviewed later to refine ELOQUENCE_PROMPT (backend/core/eloquence.py).
export interface EloquenceOverride {
  id: number;
  shortcode: string;
  ai_rationale: string | null;
  ai_was_tutorial: 0 | 1 | null;
  overridden_at: string;
}

export interface EloquenceOverridesResponse {
  success: boolean;
  overrides: EloquenceOverride[];
}

// Mirrors backend/api.py's POST /eloquence/approve.
export interface EloquenceApproveResponse {
  success: boolean;
  approved: string[];
  already_approved: string[];
  not_eloquent: string[];
  not_found: string[];
}

// Mirrors backend/routes/eloquence.py's POST /eloquence/ignore.
export interface EloquenceIgnoreResponse {
  success: boolean;
  ignored: string[];
  already_ignored: string[];
  not_found: string[];
}

// Mirrors backend/api.py's GET /eloquence/candidates — the "how many posts
// pass the criteria" preview shown before scoring. candidate_count is what
// would actually be scored; the rest explain the gap from total_over_threshold.
export interface EloquenceCandidatesResponse {
  success: boolean;
  analysis_mode: "immediate" | "batch";
  length_threshold: number;
  force: boolean;
  candidate_count: number;
  // The candidates that can be shown and hand-picked. Leaves out
  // hidden/sensitive posts and those the running job already has.
  shortcodes: string[];
  total_over_threshold: number;
  skipped_pending: number;
  skipped_prefilter: number;
}

// Mirrors backend/api.py's in-memory eloquence scoring job (POST
// /eloquence/score, GET /eloquence/score/status). In batch mode the job
// completes as soon as the OpenAI Batch jobs are submitted, with
// submitted/batch_jobs filled in; in immediate mode the verdict counters
// advance post by post until processed === total.
export interface EloquenceScoringJob {
  id: string;
  status: "running" | "complete" | "failed";
  analysis_mode: "immediate" | "batch";
  force: boolean;
  requested: number | null;
  total: number;
  candidate_count: number;
  processed: number;
  eloquent: number;
  not_eloquent: number;
  failed: number;
  submitted: number;
  batch_jobs: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  log_tail: string;
}

export interface CategoriesResponse {
  success: boolean;
  categories: { id: string; name: string; count: number }[];
  // Full canonical taxonomy (backend/core/categories.py), independent of
  // which categories currently have posts.
  canonical: string[];
  total: number;
}

// Mirrors backend/api.py's GET /queue-status. max_concurrent is currently
// always 1 (backend/api.py), so the whole processing_queue is effectively a
// single-file line — see the /versions bulk-rescan progress hook.
// One reel that has stopped making progress — GET /queue/attention.
// Mirrors backend/api.py's queue_attention(), which reconciles two sources
// that neither knows about the other: the live `processing_queue` table and
// scripts/import_state.json (the bulk importer's resumable state, the ONLY
// record of a hard failure, since api.py deletes those queue rows).
export interface AttentionItem {
  shortcode: string;
  url: string;
  // "pending" — something will still retry this on its own.
  // "abandoned" — nothing will; a manual upload is the only way forward.
  bucket: "pending" | "abandoned";
  // The finer-grained state behind `bucket`. "import_pending" means the
  // importer simply hasn't reached this URL yet.
  state: "queued" | "processing" | "retry" | "batch" | "import_pending" | "abandoned";
  source: "queue" | "import_state";
  content_type: string;
  // Backend-side retry reason, e.g. "instagram_rate_limit".
  reason: string | null;
  // Last error the import script itself saw, e.g. "202: Rate limit or quota…".
  last_error: string | null;
  attempts: number;
  // ISO timestamp — when the automatic retry is next due (retry rows only).
  retry_after: string | null;
  position: number | null;
  // Instagram collection(s) this URL was saved in, per the export.
  folders: string[];
  last_updated: string | null;
  analyzed: boolean;
  deleted: boolean;
}

// POST /queue/retry/flush — promote retry-queued reels back into the active
// queue now. `forced` echoes whether the scheduled retry_after wait was
// ignored (the "don't wait 24 hours" case) or merely brought forward.
export interface RetryFlushResponse {
  flushed: number;
  forced: boolean;
  items: string[];
}

export interface QueueAttentionResponse {
  success: boolean;
  pending: AttentionItem[];
  pending_count: number;
  abandoned: AttentionItem[];
  abandoned_count: number;
  // Counts excluded by the default filters — an item can linger in the
  // state file long after it actually succeeded, or after being deleted.
  hidden_analyzed: number;
  hidden_deleted: number;
  state_file: string;
  state_file_present: boolean;
}

// The backend answers an analysis request with 202 for TWO completely
// different things, and the response body's `detail` is the only thing that
// differs — so a client keying off HTTP status alone reports one as the
// other. `X-Serendipid-Outcome` (backend/api.py's ANALYSIS_OUTCOME_HEADER)
// carries the distinction:
//
//   retry_scheduled — Instagram blocked the download (main.py exit 2). A
//                     real dead end for now; a manual upload is the way out.
//   batch_submitted — submitted to OpenAI's Batch API under
//                     ANALYSIS_MODE=batch (exit 3). This is the pipeline
//                     WORKING; it lands within 24h. Reporting it as a
//                     blocked download is exactly the bug this header fixes.
export type AnalysisOutcomeHeader = "retry_scheduled" | "batch_submitted";

// POST /analyze, re-dispatched from the Stuck reels panel as "try downloading
// this again". Decoded rather than thrown, since HTTP status can't separate
// the outcomes above.
export type RetryDownloadResult =
  | { outcome: "analyzed"; title: string; cached: boolean }
  | { outcome: "retry_scheduled"; detail: string }
  | { outcome: "batch_submitted"; detail: string }
  | { outcome: "queued"; detail: string }
  // 409: the backend is already working on this reel — being analyzed right
  // now, or sitting in an AI batch (which it refuses to duplicate). Nothing
  // is wrong and a manual upload is not the answer, so this is deliberately
  // NOT folded into "failed".
  | { outcome: "already_in_flight"; detail: string }
  | { outcome: "timeout" }
  | { outcome: "failed"; detail: string; status: number };

// POST /manual-upload. Same 202 split applies — a manual upload under
// ANALYSIS_MODE=batch submits to the Batch API just like any other analysis,
// so this can't just check res.ok either.
export type ManualUploadResult =
  | { outcome: "analyzed"; title: string }
  | { outcome: "queued"; position: number | null }
  | { outcome: "retry_scheduled"; detail: string }
  | { outcome: "batch_submitted"; detail: string }
  | { outcome: "timeout" };

// POST /manual-upload — analyzing a reel from a hand-supplied media file.
// Shares POST /analyze's two outcomes: "ran" carries the finished analysis,
// "queued" means the backend's single analysis slot was busy (a bulk import
// holds it for hours) and this is waiting its turn. The uploaded file is
// already on the backend either way — processing_queue.media_folder keeps
// it attached to the queued row.
export interface ManualUploadResponse {
  success: boolean;
  shortcode: string;
  status: "ran" | "queued";
  position?: number;
  data?: {
    url: string;
    username: string;
    content_type: string;
    thumbnail: string;
    title: string;
    summary: string;
    tags: string[];
    music: string;
    category: string;
    needs_review: boolean;
  };
}

export interface QueueStatusResponse {
  currently_processing: string[];
  processing_count: number;
  queue: { shortcode: string; url: string; position: number }[];
  queue_count: number;
  retry_queue: unknown[];
  retry_count: number;
  // ANALYSIS_MODE=batch items in flight (see backend/core/batch_processor.py) —
  // absent nothing, just an empty list, when running in the default "immediate" mode.
  batch_pending: unknown[];
  batch_count: number;
  // Separate surface for the rescan pipeline's own OpenAI batch jobs (see
  // backend/core/rescan_batch_processor.py) — a rescan target is never in
  // currently_processing/queue/batch_pending once it reaches this state.
  rescan_batch_pending: { shortcode: string; phase: string }[];
  rescan_batch_count: number;
  analysis_mode: "immediate" | "batch";
  max_concurrent: number;
  available_slots: number;
}

// Mirrors backend/api.py's POST /batches/check.
export interface BatchCheckResponse {
  success: boolean;
  analysis_mode: "immediate" | "batch";
  summary_advanced?: string[];
  summary_failed?: string[];
  finalized?: string[];
  // Eloquence pipeline's name for "finalized" (POST /eloquence/batches/check).
  scored?: string[];
  still_waiting?: string[];
  skipped?: string;
}

// Mirrors backend/api.py's POST /reanalyze/bulk.
export interface BulkReanalyzeResponse {
  success: boolean;
  rescored: string[];
  queued: string[];
  errors: { shortcode: string; error: string }[];
}

// Mirrors backend GET /vision-failed (light post columns).
export interface VisionFailedPost {
  shortcode: string;
  url: string;
  username: string;
  title: string;
  analyzed_at: string | null;
}

export interface VisionFailedResponse {
  success: boolean;
  count: number;
  data: VisionFailedPost[];
}

export interface SearchSemanticHit {
  shortcode: string;
  similarity: number;
  url: string;
  username: string;
  title: string;
  summary: string;
  tags: string[];
  category: string[];
  thumbnail: string;
}

export interface SearchSemanticResponse {
  success: boolean;
  query: string;
  count: number;
  data: SearchSemanticHit[];
}

export interface MicroCluster {
  id: string;
  label: string;
  subLabels: string[];
  postShortcodes: string[];
}

export interface Theme {
  id: string;
  label: string;
  subLabels: string[];
  postCount: number;
  microClusters: MicroCluster[];
}

// A post plotted in the 3D vector-space view (src/app/space). Deliberately as
// light as ClientPost's fuller shape — no summary/transcripts/embedding, just
// enough to render a point, a hover preview, and a click-through lookup by
// shortcode. "theme-N" (N = 0-7) selects one of the 8 validated categorical
// hues in src/app/globals.css (--viz-series-1..8); "other" is every theme
// past the 8th, ranked by size; "unclustered" is a post with no theme at all
// (see computeThemes()'s unclusteredShortcodes). All three render as the
// shared --viz-neutral color, distinguished only by their (always-visible)
// legend/hover label — see dataviz skill's relief rule.
export type VectorSpaceColorSlot = `theme-${number}` | "other" | "unclustered";

// Mirrors backend/core/rag.py's _light_source() — the citation shape
// attached to an assistant chat message, not the full retrieved post (no
// audio_transcription/visual_analysis/text_analysis, same idea as
// ClientPost stripping `embedding`). No `thumbnail` either — that's
// resolved client-side via /api/thumbnail/{shortcode} (see ChatSourceCards)
// instead of embedding a base64 blob in every stored chat message.
export interface ChatSource {
  shortcode: string;
  similarity: number;
  url: string;
  username: string;
  title: string;
  summary: string;
  tags: string[];
  category: string[] | string;
}

// Mirrors backend/core/database.py's chat_messages table /
// _chat_message_row_to_dict (sources is JSON-decoded server-side).
export interface ChatMessage {
  id: string;
  thread_id: string;
  role: "user" | "assistant";
  content: string;
  sources: ChatSource[];
  created_at: string;
}

// Mirrors backend/core/database.py's chat_threads table.
export interface ChatThread {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
}

// GET /chat/threads/{id}'s response shape (thread + full message history).
export interface ChatThreadDetail extends ChatThread {
  messages: ChatMessage[];
}

// POST /chat/threads/{id}/messages's response shape.
export interface ChatMessageExchange {
  user_message: ChatMessage;
  assistant_message: ChatMessage;
}

// Mirrors backend/api.py's GET /view-history (backend/core/database.py's
// post_views table). Feeds the Home recommendation engine
// (src/lib/recommendations.ts) — never rendered directly.
export interface ViewHistoryEntry {
  shortcode: string;
  viewed_at: string;
}

// Mirrors backend/api.py's GET /search-history (backend/core/database.py's
// search_queries table). query_embedding is only ever consumed inside
// src/lib/recommendations.ts (server-only, same embedding-never-reaches-the-
// browser rule as Post.embedding) — never forward this type to a browser-
// facing response.
export interface SearchHistoryEntry {
  query_text: string;
  query_embedding: number[] | null;
  source: "search" | "chat";
  created_at: string;
}

// Mirrors backend/api.py's GET /study-guide-reel-history (backend/core/
// database.py's reels_study_guide table) — a post used as study-guide
// source material, a weaker/separate signal from ViewHistoryEntry above
// that never touches post_views. opened_at is the owning collection's
// last_opened_at (null until a guide in it is actually reopened after
// generation). Feeds the Home recommendation engine — never rendered
// directly.
export interface StudyGuideReelHistoryEntry {
  shortcode: string;
  collection_id: number;
  created_at: string;
  opened_at: string | null;
}

// Mirrors backend's GET /recommendations/impressions — one row per post per
// day the Home rail showed it. Feeds the recommendation engine only.
export interface RecommendationImpressionEntry {
  shortcode: string;
  shown_at: string;
  // Which feed showed it. Absent from a backend that predates the field.
  surface?: "home" | "rediscovery";
}

// The Home rail's three scorers, plus the /rediscovery page's.
export type RecommendationStrategy = "cluster" | "vector" | "hybrid" | "rediscovery";

// Response shape of src/app/api/recommendations/route.ts and
// src/app/api/rediscovery/route.ts.
export interface RecommendationsResponse {
  success: boolean;
  strategy: RecommendationStrategy;
  coldStart: boolean;
  count: number;
  posts: ClientPost[];
  // shortcode -> why it was picked ("Because you watched …"), shown on the card.
  reasons: Record<string, string>;
}

// Mirrors backend/core/database.py's study_guides table (backend/core/
// study_guide.py generates the content). shortcodes are the posts actually
// synthesized into `content`; excluded_shortcodes are ones dropped by the
// importance floor before generation (see MIN_STUDY_GUIDE_IMPORTANCE).
//
// role/position: every guide belongs to a collection (see
// StudyGuideCollection below). "final" (position 0) is the one the user
// reads first; at or under MAX_STUDY_GUIDE_POSTS it's the only guide in the
// collection. Above that cap, the pipeline also persists "full" (position
// 1, the whole-selection pass), "merge" (position 2, the combined chunk
// guides), and "chunk" (position 3+, one per chunk) — see
// backend/core/study_guide.py's generate_study_guide_pipeline().
export interface StudyGuide {
  id: number;
  title: string | null;
  content: string;
  shortcodes: string[];
  excluded_shortcodes: string[];
  source_label: string | null;
  created_at: string;
  collection_id: number | null;
  role: "final" | "full" | "merge" | "chunk";
  position: number;
  // The exact OpenAI model that generated this guide (e.g. "gpt-5.6-luna")
  // — null for guides saved before this column existed.
  model: string | null;
}

export interface StudyGuideResponse {
  success: boolean;
  data: StudyGuide;
}

export interface StudyGuidesResponse {
  success: boolean;
  count: number;
  data: StudyGuide[];
}

// Mirrors backend/core/database.py's study_guide_collections table — one
// per generation request, guides already attached and ordered (final,
// full, merge, then chunks) by GET /study-guide-collections[/{id}].
//
// POST /api/study-guide now returns a collection in status "generating"
// with an empty (or partial) `guides` array — the backend runs the actual
// pipeline in a background thread and persists each guide the instant it's
// generated, so the frontend has to poll GET /study-guide-collections[/{id}]
// to watch it fill in rather than trusting the POST response to be final.
// "interrupted" means the backend process died mid-generation (see the
// startup sweep in backend/core/database.py) — whatever guides had already
// been saved are kept, but nothing is still actively generating.
export interface StudyGuideCollection {
  id: number;
  // What this was generated from, freeform but with a recognizable prefix
  // ("Board: ...", "Search: ...", "Theme/Idea/Cluster: ...", "3D space
  // selection") stamped by every generation entry point — the /study-guides
  // corkboard parses this prefix to color-code each pile (see
  // src/lib/studyGuideSource.ts). Deliberately the only source-of-truth for
  // "what kind of thing" a collection is; a separate machine-readable type
  // column was tried and removed for being pure redundancy with this field.
  source_label: string | null;
  created_at: string;
  status: "generating" | "complete" | "failed" | "interrupted";
  error: string | null;
  expected_guide_count: number | null;
  guides: StudyGuide[];
}

export interface StudyGuideCollectionResponse {
  success: boolean;
  data: StudyGuideCollection;
}

export interface StudyGuideCollectionsResponse {
  success: boolean;
  count: number;
  data: StudyGuideCollection[];
}

// A recurring idea surfaced by src/lib/ideas.ts's v1 tag-frequency
// aggregation — see that file's module comment for why this is tag-based,
// not the real semantic claim-clustering planned as a v2. Computed entirely
// client/server-side from the cached /export payload; never returned by the
// backend.
export interface Idea {
  tag: string;
  label: string;
  count: number;
  shortcodes: string[];
}

export interface VectorSpacePoint {
  shortcode: string;
  position: [number, number, number];
  colorSlot: VectorSpaceColorSlot;
  themeId: string | null;
  themeLabel: string;
  // Set when this post's embedding sits close to a second theme's centroid
  // as well as its own (e.g. an "AI ethics" post between an AI theme and a
  // religion theme) — see computeVectorSpaceLayout() in vectorSpace.ts.
  // colorSlot/themeId/themeLabel above are unaffected (legend counts and
  // click-filtering stay keyed on the primary theme); this only tells the
  // renderer to blend a second hue into the point's dot color.
  blendColorSlot?: VectorSpaceColorSlot | null;
  blendWeight?: number; // 0-0.5, how much of blendColorSlot to mix in
  title: string | null;
  category: string[];
  thumbnail: string | null;
  videoUrl: string | null;
  // Density-based glow scaling disabled (reverted to neutral-slot-based
  // dimming in VectorSpaceScene.tsx) — field commented out, not deleted, in
  // case it's wanted again later. Was: 0-1, based on how many other points
  // sit within a fixed radius of this one (see computeGlowScales() in
  // src/lib/vectorSpace.ts) — 1 for an isolated point, down to a floor for
  // one buried in a dense cluster.
  // glowScale: number;
}

// ── Follower snapshots (/followers; backend core/followers.py) ──────────────

export type FollowerSnapshotKind = "followers" | "following";

export interface FollowerSnapshot {
  id: number;
  kind: FollowerSnapshotKind;
  taken_at: string; // ISO, when the export was downloaded
  uploaded_at: string;
  source_files: string[];
  count: number;
}

export interface FollowerEntry {
  username: string;
  href: string;
  followed_at: number | null; // unix seconds, from the export
  // Only on a followers comparison's `removed`, when a following snapshot exists.
  you_follow?: boolean;
}

export interface FollowerComparison {
  kind: FollowerSnapshotKind;
  old: FollowerSnapshot;
  new: FollowerSnapshot;
  following_snapshot_id: number | null;
  removed: FollowerEntry[];
  added: FollowerEntry[];
  unchanged_count: number;
}

export interface FollowerRelationship {
  followers: FollowerSnapshot;
  following: FollowerSnapshot;
  not_following_back: FollowerEntry[];
  // Accounts in the config's famous_accounts (≥20k followers), split out.
  famous_not_following_back: FollowerEntry[];
  you_dont_follow_back: FollowerEntry[];
  mutual_count: number;
}
