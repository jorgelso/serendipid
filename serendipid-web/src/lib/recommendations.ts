// Recommendation engine — the Home rail's three independently callable
// scorers (cluster-affinity, interest-match, hybrid) plus the /rediscovery
// page's scorer, over the same raw signals: implicit view history,
// study-guide-source history (posts used to generate a study guide — a real
// but weaker interest signal than an actual qualifying view, see
// STUDY_GUIDE_WEIGHT below), search/chat query history, the two manual
// ratings (enjoyment_rating / perceived_importance_rating), and what was
// saved recently (date_saved — see SAVE_WEIGHT).
//
// The two surfaces want opposite things from a post's age. Home is "what
// matches my taste right now": a post's save date earns it nothing, old or
// new — a recent save only says what the user is into, which lifts OTHER
// posts like it. Rediscovery is "what did I forget I saved": the older the
// save, the higher it ranks. Don't blend the two back together.
//
// What every scorer shares, applied in finalize()/pickDiverse():
//   - a post seen (watched, or just saved) in the last
//     RECENT_VIEW_EXCLUSION_DAYS is left out, and after that it comes back
//     gradually (familiarity()) — people forget;
//   - a post the same surface showed on earlier days without being opened is
//     demoted (impressionPenalty()), so the feed moves on;
//   - a small per-day shuffle (dailyJitter()), stable within a day;
//   - the final list never holds two near-duplicates and is capped per theme.
//
// Deliberately NOT signals (decided with the user): board membership, the
// AI importance score as a filter, chat sources, creators. Don't add them.
//
// Server-only (never imported by a "use client" component) — reads full
// Post.embedding via getExport(), same embedding-never-reaches-the-browser
// rule as clustering.ts/vectorSpace.ts.
//
// Hard constraint: clustering itself is untouched. Every post->theme mapping
// here is read live from getThemes() on each call — no cluster id is ever
// persisted or passed in from outside this module.

import { getEmbeddings, getExport, getThemes } from "./cache";
import {
  fetchRecommendationImpressions,
  fetchSearchHistory,
  fetchStudyGuideReelHistory,
  fetchViewHistory,
} from "./apiClient";
import { centroid, dot, normalize } from "./clustering";
import type {
  Post,
  RecommendationImpressionEntry,
  RecommendationStrategy,
  SearchHistoryEntry,
  StudyGuideReelHistoryEntry,
  Theme,
  ViewHistoryEntry,
} from "@/types/domain";

export interface RecommendationItem {
  shortcode: string;
  score: number;
  reason: string;
  // Which of the user's interests this pick came from (see Anchor) — lets the
  // final list limit how many picks one interest gets. Internal to this module.
  interestKey?: string;
}

export interface RecommendationsResult {
  strategy: RecommendationStrategy;
  items: RecommendationItem[];
  coldStart: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// How fast an interest signal (a view, a search, a study-guide use) fades.
// Measured back from the user's LAST ACTIVE DAY, not from today — see
// Signals.activityNow — so a few weeks away from the app doesn't erase what
// they were into when they left.
const RECENCY_HALF_LIFE_DAYS = 30;
const RATING_WEIGHT: Record<"liked" | "loved", number> = { liked: 2, loved: 4 };
// A rating fades slowly and only part of the way: it never drops below this
// share of its weight. At the floor a single "liked" is still worth
// 2 x 0.5 = 1, i.e. as much as a view made today (VIEW_WEIGHT) and more than
// any view that has started to fade — keep that true if either number moves.
const RATING_FLOOR = 0.5;
const RATING_HALF_LIFE_DAYS = 120;
const VIEW_WEIGHT = 1;
// Deliberately well below VIEW_WEIGHT — choosing a post as study-guide
// source material is real signal (you cared enough to synthesize it), but
// weaker than actually watching it, and must never outrank real views. It
// also does NOT mean the post was watched, so it never counts as "seen".
const STUDY_GUIDE_WEIGHT = 0.3;
const SEARCH_WEIGHT = 0.5;
// Saving a post is the most frequent thing the user does, and it happens on
// Instagram rather than here, so it's the freshest read on their taste. It
// fades faster than the other signals: a save says "into this now".
const SAVE_WEIGHT = 0.5;
const SAVE_HALF_LIFE_DAYS = 21;
// Below this a save is too old to count as a current interest.
const MIN_SAVE_SIGNAL = 0.02;
// A post viewed within this window is assumed still "fresh in mind" and
// excluded from candidacy — recommending something just opened isn't useful.
const RECENT_VIEW_EXCLUSION_DAYS = 7;
// After that window a seen post returns gradually rather than all at once:
// it starts at (1 - FAMILIARITY_MAX_PENALTY) of its score and recovers with
// this half-life. "Seen" is a real view or the save itself (the user watched
// it when they saved it) — never a rating or a study-guide use.
const FAMILIARITY_MAX_PENALTY = 0.7;
const FORGETTING_HALF_LIFE_DAYS = 30;
// Each earlier day the rail showed a post that then wasn't opened divides
// its score a little more; old impressions fade with this half-life, and an
// actual view wipes the slate (only impressions after the last view count).
// Small on purpose: scores near the top are tightly packed, so on a real
// library 0.04 already replaces about half the rail after one unopened day
// and all of it after about three. Same reasoning for DAILY_JITTER.
const IMPRESSION_PENALTY_PER_DAY = 0.04;
const IMPRESSION_HALF_LIFE_DAYS = 21;
// +/- this fraction of a post's score, re-drawn each day.
const DAILY_JITTER = 0.03;
// Rediscovery: how much of a post's score is how old the save is (its rank
// by save date within the library) vs. how well it matches current taste.
const REDISCOVERY_AGE_SHARE = 0.65;
// How many top-affinity theme buckets the cluster/hybrid scorers pull from.
const TOP_BUCKET_COUNT = 6;
// Interest matching compares each candidate against the user's strongest
// individual interests ("anchors") instead of one averaged vector. Capped
// because the cost is candidates x anchors x embedding size per request.
const MAX_ANCHORS = 80;
// A candidate's match is a blend of its closest few anchors, best first.
const ANCHOR_BLEND = [0.6, 0.25, 0.15];
// A weak anchor still counts, at no less than this share of a strong one.
// High on purpose: ratings weigh 2-8 and fade only to half, while a view or
// a save tops out at 1 or below, so a lower floor lets a handful of rated
// posts explain the whole rail and recent saves none of it.
const ANCHOR_MIN_STRENGTH = 0.8;
// At most this share of the rail from one theme.
const THEME_SHARE_CAP = 1 / 3;
// At most this share of the rail explained by one interest. Without it a
// single strongly-rated post on a broad topic is the closest match for most
// of the library and takes the whole rail.
const INTEREST_SHARE_CAP = 1 / 4;

// The backend writes naive UTC timestamps (datetime.utcnow().isoformat(), no
// zone designator), which Date.parse would read as local time.
function parseTs(iso: string | null | undefined): number {
  if (!iso) return NaN;
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso);
  return Date.parse(hasZone || !iso.includes("T") ? iso : `${iso}Z`);
}

function halfLifeDecay(ageDays: number, halfLifeDays: number): number {
  return Math.pow(0.5, Math.max(0, ageDays) / halfLifeDays);
}

function recencyWeight(isoTimestamp: string, now: number, halfLifeDays = RECENCY_HALF_LIFE_DAYS): number {
  const ts = parseTs(isoTimestamp);
  if (!Number.isFinite(ts)) return 0;
  return halfLifeDecay((now - ts) / DAY_MS, halfLifeDays);
}

function rawRatingWeight(post: Post): number {
  let weight = 0;
  if (post.enjoyment_rating) weight += RATING_WEIGHT[post.enjoyment_rating as "liked" | "loved"];
  if (post.perceived_importance_rating) {
    weight += RATING_WEIGHT[post.perceived_importance_rating as "liked" | "loved"];
  }
  return weight;
}

// A rated post's pull: its rating weight, faded gently from when it was
// rated (measured back from the last active day, like every other signal)
// down to RATING_FLOOR of itself. No date (older backend): not faded.
function ratingBoost(post: Post, signals: { activityNow: number }): number {
  const weight = rawRatingWeight(post);
  if (weight <= 0 || !post.rated_at) return weight;
  const fade = recencyWeight(post.rated_at, signals.activityNow, RATING_HALF_LIFE_DAYS);
  return weight * (RATING_FLOOR + (1 - RATING_FLOOR) * fade);
}

interface Signals {
  posts: Post[];
  postsByShortcode: Map<string, Post>;
  embeddingByShortcode: Map<string, Float32Array>;
  themes: Theme[];
  // shortcode -> themeId | "unclustered", read fresh from getThemes() every
  // call — never a stored/persisted cluster id.
  themeOf: Map<string, string>;
  // shortcode -> micro-cluster id (near-duplicate group). Absent for
  // unclustered posts.
  microClusterOf: Map<string, string>;
  themeCentroids: Map<string, Float32Array>;
  views: ViewHistoryEntry[];
  viewsByShortcode: Map<string, ViewHistoryEntry[]>;
  // shortcode -> most recent view (ms). Only real qualifying views.
  lastViewedAt: Map<string, number>;
  // shortcode -> the last time the user certainly had it in front of them:
  // the later of the last view and the save date.
  lastSeenAt: Map<string, number>;
  studyGuideReels: StudyGuideReelHistoryEntry[];
  studyGuideReelsByShortcode: Map<string, StudyGuideReelHistoryEntry[]>;
  searches: SearchHistoryEntry[];
  impressionsByShortcode: Map<string, RecommendationImpressionEntry[]>;
  // The real current time — used for anything about the user's memory of a
  // post (recent-view exclusion, forgetting, impressions, save age).
  now: number;
  // The most recent interest event (view / search / study-guide use / save),
  // never later than `now`. Interest signals decay back from here.
  activityNow: number;
}

type Surface = "home" | "rediscovery";

async function loadSignals(surface: Surface = "home"): Promise<Signals> {
  const [
    { posts: allPosts },
    { themes, unclusteredShortcodes },
    embeddingByShortcode,
    viewHistoryResp,
    studyGuideReelHistoryResp,
    searchHistoryResp,
    impressions,
  ] =
    await Promise.all([
      getExport(),
      getThemes(),
      getEmbeddings(),
      fetchViewHistory(),
      fetchStudyGuideReelHistory(),
      fetchSearchHistory(),
      fetchRecommendationImpressions(),
    ]);

  // Sensitive-folder posts (backend/core/sensitive.py) are never a
  // recommendation candidate or signal — not even when the backend serves
  // them (--show-sensitive). Dropping them here keeps them out of every
  // scorer, the cold-start fallback, rating boosts and theme centroids.
  const posts = allPosts.filter((p) => !p.is_sensitive);
  const postsByShortcode = new Map(posts.map((p) => [p.shortcode, p]));

  const themeOf = new Map<string, string>();
  const microClusterOf = new Map<string, string>();
  for (const sc of unclusteredShortcodes) themeOf.set(sc, "unclustered");
  for (const theme of themes) {
    for (const mc of theme.microClusters) {
      for (const sc of mc.postShortcodes) {
        themeOf.set(sc, theme.id);
        microClusterOf.set(sc, `${theme.id}/${mc.id}`);
      }
    }
  }
  // Defensive: a post absent from both lists (shouldn't happen) still gets a
  // bucket rather than silently dropping out of candidacy.
  for (const post of posts) {
    if (!themeOf.has(post.shortcode)) themeOf.set(post.shortcode, "unclustered");
  }

  const themeCentroids = new Map<string, Float32Array>();
  for (const theme of themes) {
    const vecs: Float32Array[] = [];
    for (const mc of theme.microClusters) {
      for (const sc of mc.postShortcodes) {
        if (!postsByShortcode.has(sc)) continue;
        const v = embeddingByShortcode.get(sc);
        if (v) vecs.push(v);
      }
    }
    if (vecs.length > 0) themeCentroids.set(theme.id, centroid(vecs));
  }

  const now = Date.now();
  let latestActivity = 0;
  const noteActivity = (ts: number) => {
    if (Number.isFinite(ts) && ts <= now && ts > latestActivity) latestActivity = ts;
  };

  const views = viewHistoryResp.data;
  const viewsByShortcode = new Map<string, ViewHistoryEntry[]>();
  const lastViewedAt = new Map<string, number>();
  for (const v of views) {
    const list = viewsByShortcode.get(v.shortcode);
    if (list) list.push(v);
    else viewsByShortcode.set(v.shortcode, [v]);
    const ts = parseTs(v.viewed_at);
    noteActivity(ts);
    if (Number.isFinite(ts) && ts > (lastViewedAt.get(v.shortcode) ?? 0)) lastViewedAt.set(v.shortcode, ts);
  }

  const studyGuideReels = studyGuideReelHistoryResp.data;
  const studyGuideReelsByShortcode = new Map<string, StudyGuideReelHistoryEntry[]>();
  for (const r of studyGuideReels) {
    const list = studyGuideReelsByShortcode.get(r.shortcode);
    if (list) list.push(r);
    else studyGuideReelsByShortcode.set(r.shortcode, [r]);
    noteActivity(parseTs(studyGuideEventTimestamp(r)));
  }

  for (const s of searchHistoryResp.data) noteActivity(parseTs(s.created_at));

  const lastSeenAt = new Map(lastViewedAt);
  for (const post of posts) {
    const ts = parseTs(post.date_saved);
    if (!Number.isFinite(ts) || ts > now) continue;
    noteActivity(ts);
    if (ts > (lastSeenAt.get(post.shortcode) ?? 0)) lastSeenAt.set(post.shortcode, ts);
  }

  // Each surface rotates on what IT showed; the other's impressions don't count.
  const impressionsByShortcode = new Map<string, RecommendationImpressionEntry[]>();
  for (const imp of impressions) {
    if ((imp.surface ?? "home") !== surface) continue;
    const list = impressionsByShortcode.get(imp.shortcode);
    if (list) list.push(imp);
    else impressionsByShortcode.set(imp.shortcode, [imp]);
  }

  return {
    posts,
    postsByShortcode,
    embeddingByShortcode,
    themes,
    themeOf,
    microClusterOf,
    themeCentroids,
    views,
    viewsByShortcode,
    lastViewedAt,
    lastSeenAt,
    studyGuideReels,
    studyGuideReelsByShortcode,
    searches: searchHistoryResp.data,
    impressionsByShortcode,
    now,
    activityNow: latestActivity || now,
  };
}

function isColdStart(signals: Signals): boolean {
  if (signals.views.length > 0) return false;
  if (signals.studyGuideReels.length > 0) return false;
  if (signals.searches.length > 0) return false;
  return !signals.posts.some(
    (p) => p.enjoyment_rating || p.perceived_importance_rating || saveScore(p, signals) >= MIN_SAVE_SIGNAL
  );
}

function fallback(strategy: RecommendationStrategy, posts: Post[], limit: number): RecommendationsResult {
  const sorted = [...posts].sort((a, b) => {
    const ai = a.importance ?? 0;
    const bi = b.importance ?? 0;
    if (bi !== ai) return bi - ai;
    return (parseTs(b.analyzed_at) || 0) - (parseTs(a.analyzed_at) || 0);
  });
  return {
    strategy,
    coldStart: true,
    items: sorted.slice(0, limit).map((p) => ({
      shortcode: p.shortcode,
      score: p.importance ?? 0,
      reason: "Not enough activity yet — one of your most important recent posts",
    })),
  };
}

// Per-event, recency-decayed sum — NOT a flat view count. Watching the same
// post 5 times recently outscores watching it once; watching it 5 times long
// before the user's latest activity decays back toward ~0, same as a single
// old view would.
function viewScore(shortcode: string, signals: Signals): number {
  const events = signals.viewsByShortcode.get(shortcode);
  if (!events) return 0;
  let total = 0;
  for (const v of events) total += recencyWeight(v.viewed_at, signals.activityNow);
  return VIEW_WEIGHT * total;
}

// The timestamp a single study-guide link's recency decays from: whichever
// is more recent, when it was made or when its collection was last opened.
// Reopening an old study guide is a fresh "I still care about this" event,
// so it resets the decay the same way a rewatch does for a real view,
// rather than the link's importance only ever fading from its creation date.
function studyGuideEventTimestamp(entry: StudyGuideReelHistoryEntry): string {
  if (!entry.opened_at) return entry.created_at;
  return parseTs(entry.opened_at) > parseTs(entry.created_at) ? entry.opened_at : entry.created_at;
}

// Same per-event, recency-decayed sum as viewScore, scaled down by
// STUDY_GUIDE_WEIGHT — the same reel used as source material for several
// study guides (or a study guide reopened many times) outscores a single
// old, never-reopened one, but never outscores an actual qualifying view.
function studyGuideScore(shortcode: string, signals: Signals): number {
  const events = signals.studyGuideReelsByShortcode.get(shortcode);
  if (!events) return 0;
  let total = 0;
  for (const e of events) total += recencyWeight(studyGuideEventTimestamp(e), signals.activityNow);
  return STUDY_GUIDE_WEIGHT * total;
}

// How strongly a post's save counts as a current interest. Only a real save
// date qualifies — analyzed_at is when the import ran, not when it was saved.
function saveScore(post: Post, signals: Signals): number {
  if (!post.date_saved) return 0;
  return SAVE_WEIGHT * recencyWeight(post.date_saved, signals.activityNow, SAVE_HALF_LIFE_DAYS);
}

// How much of its score a post keeps given when the user last SAW it (a
// view, or the save itself): 1 if never; (1 - FAMILIARITY_MAX_PENALTY) right
// after the exclusion window ends, recovering toward 1 as that recedes.
// Being rated or used in a study guide is not seeing it and costs nothing.
function familiarity(shortcode: string, signals: Signals): number {
  const last = signals.lastSeenAt.get(shortcode);
  if (!last) return 1;
  const daysPastWindow = (signals.now - last) / DAY_MS - RECENT_VIEW_EXCLUSION_DAYS;
  return 1 - FAMILIARITY_MAX_PENALTY * halfLifeDecay(daysPastWindow, FORGETTING_HALF_LIFE_DAYS);
}

function dayKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

// 1 for a post the rail hasn't been showing; lower for each earlier day it
// was shown since the user last opened it. Today's own impressions don't
// count, so the rail is the same every time it loads on a given day.
function impressionPenalty(shortcode: string, signals: Signals): number {
  const events = signals.impressionsByShortcode.get(shortcode);
  if (!events) return 1;
  const lastView = signals.lastViewedAt.get(shortcode) ?? 0;
  const today = dayKey(signals.now);
  const days = new Map<string, number>();
  for (const e of events) {
    const ts = parseTs(e.shown_at);
    if (!Number.isFinite(ts) || ts <= lastView) continue;
    const key = dayKey(ts);
    if (key === today) continue;
    if (ts > (days.get(key) ?? 0)) days.set(key, ts);
  }
  let shownDays = 0;
  for (const ts of days.values()) {
    shownDays += halfLifeDecay((signals.now - ts) / DAY_MS, IMPRESSION_HALF_LIFE_DAYS);
  }
  return 1 / (1 + IMPRESSION_PENALTY_PER_DAY * shownDays);
}

// Deterministic per (post, day): 1 +/- DAILY_JITTER. FNV-1a over the key,
// then a final mix — without it two consecutive dates (keys differing in
// their last character) hash to nearly the same value and nothing moves.
function dailyJitter(shortcode: string, signals: Signals): number {
  const key = `${dayKey(signals.now)}|${shortcode}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  const unit = (h >>> 0) / 0xffffffff;
  return 1 + DAILY_JITTER * (2 * unit - 1);
}

// The shared tail of every scorer's per-post score.
function finalize(shortcode: string, base: number, signals: Signals): number {
  return base * familiarity(shortcode, signals) * impressionPenalty(shortcode, signals) * dailyJitter(shortcode, signals);
}

function recentlyViewedShortcodes(signals: Signals, windowDays = RECENT_VIEW_EXCLUSION_DAYS): Set<string> {
  const cutoff = signals.now - windowDays * DAY_MS;
  const out = new Set<string>();
  for (const [shortcode, ts] of signals.lastSeenAt) {
    if (ts >= cutoff) out.add(shortcode);
  }
  return out;
}

function membersByBucket(signals: Signals): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const [shortcode, themeId] of signals.themeOf) {
    const list = map.get(themeId);
    if (list) list.push(shortcode);
    else map.set(themeId, [shortcode]);
  }
  return map;
}

// Greedy pick from best-first candidates: never two posts from the same
// near-duplicate group, at most THEME_SHARE_CAP of the list from one theme
// ("unclustered" is a grab-bag, not a theme, so it isn't capped) and at most
// INTEREST_SHARE_CAP of it explained by the same interest. If
// the caps leave the list short, the best skipped posts fill it — a short
// rail is worse than a slightly lopsided one — but never a near-duplicate.
function pickDiverse(ranked: RecommendationItem[], limit: number, signals: Signals): RecommendationItem[] {
  const themeCap = Math.max(1, Math.ceil(limit * THEME_SHARE_CAP));
  const interestCap = Math.max(1, Math.ceil(limit * INTEREST_SHARE_CAP));
  const perTheme = new Map<string, number>();
  const perInterest = new Map<string, number>();
  const usedMicroClusters = new Set<string>();
  const picked: RecommendationItem[] = [];
  const overflow: RecommendationItem[] = [];

  for (const item of ranked) {
    if (picked.length >= limit) break;
    const micro = signals.microClusterOf.get(item.shortcode);
    if (micro && usedMicroClusters.has(micro)) continue;
    const theme = signals.themeOf.get(item.shortcode) ?? "unclustered";
    const overTheme = theme !== "unclustered" && (perTheme.get(theme) ?? 0) >= themeCap;
    const overInterest = item.interestKey !== undefined && (perInterest.get(item.interestKey) ?? 0) >= interestCap;
    if (overTheme || overInterest) {
      overflow.push(item);
      continue;
    }
    if (micro) usedMicroClusters.add(micro);
    perTheme.set(theme, (perTheme.get(theme) ?? 0) + 1);
    if (item.interestKey !== undefined) {
      perInterest.set(item.interestKey, (perInterest.get(item.interestKey) ?? 0) + 1);
    }
    picked.push(item);
  }

  for (const item of overflow) {
    if (picked.length >= limit) break;
    const micro = signals.microClusterOf.get(item.shortcode);
    if (micro && usedMicroClusters.has(micro)) continue;
    if (micro) usedMicroClusters.add(micro);
    picked.push(item);
  }

  return picked.sort((a, b) => b.score - a.score);
}

// Recency-weighted affinity per theme bucket (including an explicit
// "unclustered" pseudo-bucket, never dropped) — built from views mapped to
// each post's CURRENT theme, rated posts, and search-query similarity to
// theme centroids. "unclustered" has no centroid, so it only accrues
// affinity from direct engagement (views/ratings), never from query
// similarity — it still competes for a top-bucket slot on that basis alone.
function computeClusterAffinity(signals: Signals): Map<string, number> {
  const affinity = new Map<string, number>();
  const bump = (id: string, amount: number) => {
    if (amount <= 0) return;
    affinity.set(id, (affinity.get(id) ?? 0) + amount);
  };

  for (const shortcode of signals.viewsByShortcode.keys()) {
    const themeId = signals.themeOf.get(shortcode);
    if (themeId) bump(themeId, viewScore(shortcode, signals));
  }

  for (const shortcode of signals.studyGuideReelsByShortcode.keys()) {
    const themeId = signals.themeOf.get(shortcode);
    if (themeId) bump(themeId, studyGuideScore(shortcode, signals));
  }

  for (const post of signals.posts) {
    const themeId = signals.themeOf.get(post.shortcode);
    if (!themeId) continue;
    bump(themeId, ratingBoost(post, signals) + saveScore(post, signals));
  }

  for (const s of signals.searches) {
    if (!s.query_embedding) continue;
    const qVec = normalize(Float32Array.from(s.query_embedding));
    const w = SEARCH_WEIGHT * recencyWeight(s.created_at, signals.activityNow);
    if (w <= 0) continue;
    for (const [themeId, centroidVec] of signals.themeCentroids) {
      const sim = dot(qVec, centroidVec);
      if (sim > 0) bump(themeId, w * sim);
    }
  }

  return affinity;
}

// One thing the user showed interest in: a post they watched, rated, used in
// a study guide or saved recently, or something they searched for. Candidates are matched
// against these individually — averaging them into a single vector (what
// this module used to do) lands between unrelated interests and favors
// generic posts that are mildly similar to everything.
interface Anchor {
  // null for a search query.
  shortcode: string | null;
  vec: Float32Array;
  // 0..1 share of a strong anchor's pull — see ANCHOR_MIN_STRENGTH.
  strength: number;
  reason: string;
  // Stable id for INTEREST_SHARE_CAP: the post's shortcode, or the query.
  key: string;
}

function quote(text: string | null | undefined, max = 60): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "a post";
  return `“${clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean}”`;
}

function buildAnchors(signals: Signals): Anchor[] {
  const raw: { shortcode: string | null; vec: Float32Array; weight: number; reason: string }[] = [];

  const engaged = new Set<string>([
    ...signals.viewsByShortcode.keys(),
    ...signals.studyGuideReelsByShortcode.keys(),
  ]);
  for (const post of signals.posts) {
    if (rawRatingWeight(post) > 0 || saveScore(post, signals) >= MIN_SAVE_SIGNAL) engaged.add(post.shortcode);
  }

  for (const shortcode of engaged) {
    const post = signals.postsByShortcode.get(shortcode);
    const vec = signals.embeddingByShortcode.get(shortcode);
    if (!post || !vec) continue;
    const viewed = viewScore(shortcode, signals);
    const studied = studyGuideScore(shortcode, signals);
    const rated = ratingBoost(post, signals);
    const saved = saveScore(post, signals);
    const weight = viewed + studied + rated + saved;
    if (weight <= 0) continue;
    // Name the strongest thing the user actually did with it.
    const title = quote(post.title);
    const strongest = Math.max(rated, viewed, studied, saved);
    const reason =
      strongest === rated
        ? `Because you rated ${title}`
        : strongest === viewed
          ? `Because you watched ${title}`
          : strongest === saved
            ? `Because you recently saved ${title}`
            : `Because you used ${title} in a study guide`;
    raw.push({ shortcode, vec, weight, reason });
  }

  // The same query searched several times is one interest, not several.
  const searches = new Map<string, { vec: Float32Array; weight: number; text: string }>();
  for (const s of signals.searches) {
    if (!s.query_embedding) continue;
    const weight = SEARCH_WEIGHT * recencyWeight(s.created_at, signals.activityNow);
    if (weight <= 0) continue;
    const key = s.query_text.trim().toLowerCase();
    const existing = searches.get(key);
    if (existing) existing.weight += weight;
    else searches.set(key, { vec: normalize(Float32Array.from(s.query_embedding)), weight, text: s.query_text });
  }
  for (const s of searches.values()) {
    raw.push({ shortcode: null, vec: s.vec, weight: s.weight, reason: `Because you searched ${quote(s.text)}` });
  }

  raw.sort((a, b) => b.weight - a.weight);
  const top = raw.slice(0, MAX_ANCHORS);
  const maxWeight = top[0]?.weight ?? 0;
  if (maxWeight <= 0) return [];
  return top.map((a) => ({
    shortcode: a.shortcode,
    vec: a.vec,
    // Square root: a rated post shouldn't drown out a watched one 4:1.
    strength: ANCHOR_MIN_STRENGTH + (1 - ANCHOR_MIN_STRENGTH) * Math.sqrt(a.weight / maxWeight),
    reason: a.reason,
    key: a.shortcode ?? `search:${a.reason}`,
  }));
}

// How well a post matches the user's interests: a blend of its closest few
// anchors (so one strong match is enough, and matching two interests is a
// little better), with the closest one named as the reason. A post is never
// matched against itself — otherwise everything already engaged with would
// rank first as its own best match.
function interestMatch(
  shortcode: string,
  vec: Float32Array,
  anchors: Anchor[]
): { score: number; reason: string; interestKey: string } | null {
  const best: { value: number; reason: string; key: string }[] = [];
  for (const anchor of anchors) {
    if (anchor.shortcode === shortcode) continue;
    const value = dot(anchor.vec, vec) * anchor.strength;
    if (value <= 0) continue;
    if (best.length < ANCHOR_BLEND.length) {
      best.push({ value, reason: anchor.reason, key: anchor.key });
      best.sort((a, b) => b.value - a.value);
    } else if (value > best[best.length - 1].value) {
      best[best.length - 1] = { value, reason: anchor.reason, key: anchor.key };
      best.sort((a, b) => b.value - a.value);
    }
  }
  if (best.length === 0) return null;
  // Renormalized over however many anchors there were to blend.
  let score = 0;
  let weightSum = 0;
  for (let i = 0; i < best.length; i++) {
    score += ANCHOR_BLEND[i] * best[i].value;
    weightSum += ANCHOR_BLEND[i];
  }
  return { score: score / weightSum, reason: best[0].reason, interestKey: best[0].key };
}

function byScore(a: RecommendationItem, b: RecommendationItem): number {
  return b.score - a.score;
}

// Scorer 1: cluster picks which theme buckets to pull from; within a
// bucket, candidates are ranked by importance (no embedding similarity
// here — that's what distinguishes this scorer from hybrid). Buckets are visited in affinity order and each gives
// at most its theme share, so the rail spans the user's top themes.
export async function scoreClusterAffinity(limit: number): Promise<RecommendationsResult> {
  const signals = await loadSignals();
  if (isColdStart(signals)) return fallback("cluster", signals.posts, limit);

  const affinity = computeClusterAffinity(signals);
  const rankedBuckets = Array.from(affinity.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_BUCKET_COUNT)
    .map(([id]) => id);

  const excluded = recentlyViewedShortcodes(signals);
  const buckets = membersByBucket(signals);
  const perBucketCap = Math.max(1, Math.ceil(limit * THEME_SHARE_CAP));
  const items: RecommendationItem[] = [];
  const leftovers: RecommendationItem[] = [];
  const usedMicroClusters = new Set<string>();

  for (const bucketId of rankedBuckets) {
    const label =
      bucketId === "unclustered" ? "posts you haven't sorted into a theme yet" : (signals.themes.find((t) => t.id === bucketId)?.label ?? bucketId);

    const ranked = (buckets.get(bucketId) ?? [])
      .filter((sc) => !excluded.has(sc))
      .map((sc) => signals.postsByShortcode.get(sc))
      .filter((p): p is Post => Boolean(p))
      .map((p) => ({
        shortcode: p.shortcode,
        score: finalize(p.shortcode, (p.importance ?? 3) / 5, signals),
        reason: `From your top theme: ${label}`,
      }))
      .sort(byScore);

    let taken = 0;
    for (const item of ranked) {
      const micro = signals.microClusterOf.get(item.shortcode);
      if (micro && usedMicroClusters.has(micro)) continue;
      if (taken >= perBucketCap || items.length >= limit) {
        leftovers.push(item);
        continue;
      }
      if (micro) usedMicroClusters.add(micro);
      items.push(item);
      taken++;
    }
  }

  // Fewer top themes than the caps need: fill from what was held back.
  for (const item of leftovers.sort(byScore)) {
    if (items.length >= limit) break;
    const micro = signals.microClusterOf.get(item.shortcode);
    if (micro && usedMicroClusters.has(micro)) continue;
    if (micro) usedMicroClusters.add(micro);
    items.push(item);
  }

  return { strategy: "cluster", coldStart: false, items };
}

// Scorer 2: rank every not-recently-viewed post by how closely it matches
// one of the user's individual interests (see interestMatch()).
export async function scoreInterestVector(limit: number): Promise<RecommendationsResult> {
  const signals = await loadSignals();
  if (isColdStart(signals)) return fallback("vector", signals.posts, limit);

  const anchors = buildAnchors(signals);
  if (anchors.length === 0) return fallback("vector", signals.posts, limit);

  const excluded = recentlyViewedShortcodes(signals);
  const items: RecommendationItem[] = [];
  for (const post of signals.posts) {
    if (excluded.has(post.shortcode)) continue;
    const vec = signals.embeddingByShortcode.get(post.shortcode);
    if (!vec) continue;
    const match = interestMatch(post.shortcode, vec, anchors);
    if (!match) continue;
    items.push({
      shortcode: post.shortcode,
      score: finalize(post.shortcode, match.score, signals),
      reason: match.reason,
      interestKey: match.interestKey,
    });
  }
  items.sort(byScore);
  return { strategy: "vector", coldStart: false, items: pickDiverse(items, limit, signals) };
}

// Scorer 3 (the original ask): cluster-affinity picks which theme buckets to
// pull from; within each, the interest match picks which posts, blended with
// importance. Unclustered candidates are never excluded just
// because their cluster is uncategorized — they're always scored the same
// way, bypassing bucket/affinity gating entirely, rather than needing
// "unclustered" to win a top-bucket slot.
export async function scoreHybrid(limit: number): Promise<RecommendationsResult> {
  const signals = await loadSignals();
  if (isColdStart(signals)) return fallback("hybrid", signals.posts, limit);

  const affinity = computeClusterAffinity(signals);
  const rankedThemeBuckets = Array.from(affinity.entries())
    .filter(([id]) => id !== "unclustered")
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_BUCKET_COUNT)
    .map(([id]) => id);

  const anchors = buildAnchors(signals);
  const excluded = recentlyViewedShortcodes(signals);
  const buckets = membersByBucket(signals);

  function scoreCandidate(post: Post, fallbackReason: string): RecommendationItem {
    const vec = signals.embeddingByShortcode.get(post.shortcode);
    const match = vec ? interestMatch(post.shortcode, vec, anchors) : null;
    const importanceNorm = (post.importance ?? 3) / 5;
    const base = 0.7 * (match?.score ?? 0) + 0.3 * importanceNorm;
    return {
      shortcode: post.shortcode,
      score: finalize(post.shortcode, base, signals),
      reason: match?.reason ?? fallbackReason,
      interestKey: match?.interestKey,
    };
  }

  const items: RecommendationItem[] = [];
  const seen = new Set<string>();
  const candidateBuckets: [string, string][] = rankedThemeBuckets.map((themeId) => [
    themeId,
    `From your top theme: ${signals.themes.find((t) => t.id === themeId)?.label ?? themeId}`,
  ]);
  candidateBuckets.push(["unclustered", "Similar to what you've been engaging with"]);

  for (const [bucketId, fallbackReason] of candidateBuckets) {
    for (const sc of buckets.get(bucketId) ?? []) {
      if (excluded.has(sc) || seen.has(sc)) continue;
      const post = signals.postsByShortcode.get(sc);
      if (!post) continue;
      seen.add(sc);
      items.push(scoreCandidate(post, fallbackReason));
    }
  }

  items.sort(byScore);
  return { strategy: "hybrid", coldStart: false, items: pickDiverse(items, limit, signals) };
}

function ago(ts: number, now: number): string {
  const days = Math.max(0, Math.round((now - ts) / DAY_MS));
  if (days < 60) return days === 1 ? "1 day ago" : `${days} days ago`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `${months} months ago`;
  return `${Math.round(months / 12)} years ago`;
}

// The /rediscovery feed: old saves first. A post's place in the library by
// save date (oldest = 1, newest = 0) is most of its score; how well it
// matches current taste breaks ties among saves of similar age, so the feed
// isn't simply "sort by date". The shared tail does the rest — a post seen
// recently is held back and returns gradually, one shown here on earlier
// days without being opened gives way to another. Posts with no known save
// date sit in the middle rather than being guessed at.
export async function scoreRediscovery(limit: number): Promise<RecommendationsResult> {
  const signals = await loadSignals("rediscovery");

  const dated = signals.posts
    .map((p) => ({ shortcode: p.shortcode, ts: parseTs(p.date_saved) }))
    .filter((d) => Number.isFinite(d.ts))
    .sort((a, b) => a.ts - b.ts);
  const savedAt = new Map(dated.map((d) => [d.shortcode, d.ts]));
  const ageRank = new Map<string, number>();
  dated.forEach((d, i) => ageRank.set(d.shortcode, dated.length > 1 ? 1 - i / (dated.length - 1) : 1));

  const anchors = buildAnchors(signals);
  const excluded = recentlyViewedShortcodes(signals);
  const items: RecommendationItem[] = [];

  for (const post of signals.posts) {
    if (excluded.has(post.shortcode)) continue;
    const vec = signals.embeddingByShortcode.get(post.shortcode);
    const match = vec && anchors.length > 0 ? interestMatch(post.shortcode, vec, anchors) : null;
    const base =
      REDISCOVERY_AGE_SHARE * (ageRank.get(post.shortcode) ?? 0.5) +
      (1 - REDISCOVERY_AGE_SHARE) * (match?.score ?? 0);

    const saved = savedAt.get(post.shortcode);
    const viewed = signals.lastViewedAt.get(post.shortcode);
    let reason = saved ? `Saved ${ago(saved, signals.now)}` : "Save date unknown";
    if (viewed) reason += ` · last watched ${ago(viewed, signals.now)}`;

    // No interestKey: the per-interest cap is about taste picks, and these
    // are picked for their age.
    items.push({ shortcode: post.shortcode, score: finalize(post.shortcode, base, signals), reason });
  }

  items.sort(byScore);
  return { strategy: "rediscovery", coldStart: false, items: pickDiverse(items, limit, signals) };
}

export async function getRecommendations(
  strategy: RecommendationStrategy,
  limit: number
): Promise<RecommendationsResult> {
  switch (strategy) {
    case "cluster":
      return scoreClusterAffinity(limit);
    case "vector":
      return scoreInterestVector(limit);
    case "hybrid":
      return scoreHybrid(limit);
    case "rediscovery":
      return scoreRediscovery(limit);
  }
}
