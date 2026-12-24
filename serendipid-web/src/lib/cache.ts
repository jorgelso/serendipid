import { createHash } from "node:crypto";
import { fetchCategories, fetchChangelog, fetchEmbeddings, fetchExport } from "./apiClient";
import { computeThemes } from "./clustering";
import { computeIdeas } from "./ideas";
import { thumbnailVersion } from "./posts";
import { computeVectorSpaceLayout } from "./vectorSpace";
import type {
  CategoriesResponse,
  ChangelogResponse,
  EmbeddingIndex,
  ExportPayload,
  Idea,
  Post,
  Theme,
  VectorSpacePoint,
} from "@/types/domain";

interface AppCache {
  exportPayload: ExportPayload | null;
  exportFetchedAt: string | null;
  // Date.now() of the same fetch, for the EXPORT_TTL_MS staleness check.
  exportFetchedAtMs: number;
  // Bumped every time a new payload is stored. Derived caches remember the
  // seq they were computed from, so "same payload" is a number compare.
  exportSeq: number;
  // Lazily built per payload (see getPostByShortcode / getDerivedSignatures).
  postIndex: { forSeq: number; byShortcode: Map<string, Post> } | null;
  signatures: { forSeq: number; themes: string | null; vectorSpace: string | null } | null;
  // Shared by concurrent getExport() callers so a cold cache costs one
  // /export fetch, not one per request that raced in before it landed.
  exportInFlight: Promise<ExportPayload> | null;
  // Bumped by invalidateCache() — a fetch started before an invalidation
  // must not repopulate the cache with pre-mutation data when it lands.
  exportGeneration: number;
  // Survives invalidateCache() on purpose: post edits don't change vectors.
  // Staleness is decided by comparing `forExportFingerprint` against the
  // current export's embeddings_fingerprint instead (see getEmbeddings()).
  embeddings: { index: EmbeddingIndex; forExportFingerprint: string | null } | null;
  embeddingsInFlight: { forExportFingerprint: string | null; promise: Promise<EmbeddingIndex> } | null;
  // themes/vectorSpace also survive invalidateCache(): clustering and the
  // UMAP layout are the expensive derivations and most mutations (ratings,
  // review flags, eloquence verdicts) change none of their inputs. Each is
  // reused while it was computed from the current payload (`*ForSeq`) or
  // from one with an identical input signature (see getDerivedSignatures()).
  themes: Theme[] | null;
  unclusteredShortcodes: string[] | null;
  themesComputedAt: string | null;
  themesForSeq: number;
  themesSignature: string | null;
  vectorSpace: VectorSpacePoint[] | null;
  vectorSpaceComputedAt: string | null;
  vectorSpaceForSeq: number;
  vectorSpaceSignature: string | null;
  changelog: ChangelogResponse | null;
  changelogFetchedAt: string | null;
  categories: CategoriesResponse | null;
  categoriesFetchedAt: string | null;
  // Keyed by themeId, "" for the whole-library computation — cheap enough
  // (pure aggregation over already-cached posts, see src/lib/ideas.ts) that
  // caching per-scope is just to avoid recomputing on repeat page views.
  ideas: Map<string, Idea[]> | null;
}

// Stored on globalThis (not a plain module-level variable) so it survives
// Next.js dev-server hot-module-reload re-evaluating this module.
declare global {
  var __serendipidCache: AppCache | undefined;
}

function emptyCache(): AppCache {
  return {
    exportPayload: null,
    exportFetchedAt: null,
    exportFetchedAtMs: 0,
    exportSeq: 0,
    postIndex: null,
    signatures: null,
    exportInFlight: null,
    exportGeneration: 0,
    embeddings: null,
    embeddingsInFlight: null,
    themes: null,
    unclusteredShortcodes: null,
    themesComputedAt: null,
    themesForSeq: -1,
    themesSignature: null,
    vectorSpace: null,
    vectorSpaceComputedAt: null,
    vectorSpaceForSeq: -1,
    vectorSpaceSignature: null,
    changelog: null,
    changelogFetchedAt: null,
    categories: null,
    categoriesFetchedAt: null,
    ideas: null,
  };
}

function getCache(): AppCache {
  const existing = globalThis.__serendipidCache;
  if (!existing) {
    globalThis.__serendipidCache = emptyCache();
  } else if (existing.exportSeq === undefined) {
    // An object left on globalThis by an older version of this module (dev
    // HMR keeps it across edits): fill in the fields it predates rather than
    // doing arithmetic on undefined.
    globalThis.__serendipidCache = { ...emptyCache(), ...existing };
  }
  return globalThis.__serendipidCache!;
}

// How long a cached /export is served before a background refetch is kicked
// off. Mutations made through this app invalidate explicitly; the TTL is what
// lets posts added by other clients (iOS share extension, browser extension,
// a bulk import) show up without pressing "Rescan library".
const EXPORT_TTL_MS = 60_000;

function startExportFetch(cache: AppCache): Promise<ExportPayload> {
  const generation = cache.exportGeneration;
  const promise = fetchExport()
    .then((payload) => {
      if (cache.exportGeneration === generation) {
        cache.exportPayload = payload;
        cache.exportFetchedAt = new Date().toISOString();
        cache.exportFetchedAtMs = Date.now();
        cache.exportSeq += 1;
        cache.postIndex = null;
        cache.signatures = null;
        // Ideas are cheap and depend on post text, so they simply follow the
        // payload. Themes/vector-space are not cleared here: getThemes() and
        // getVectorSpace() compare input signatures and recompute only when
        // what they are built from actually changed.
        cache.ideas = null;
      }
      return payload;
    })
    .finally(() => {
      if (cache.exportInFlight === promise) cache.exportInFlight = null;
    });
  cache.exportInFlight = promise;
  return promise;
}

export async function getExport(forceRefresh = false): Promise<ExportPayload> {
  if (forceRefresh) invalidateCache();
  const cache = getCache();
  if (cache.exportPayload) {
    // Stale-while-revalidate: past the TTL the cached payload is still
    // returned immediately and one background refetch replaces it when it
    // lands. A failed refetch keeps the stale payload and is retried by the
    // next call.
    if (!cache.exportInFlight && Date.now() - cache.exportFetchedAtMs > EXPORT_TTL_MS) {
      startExportFetch(cache).catch(() => {});
    }
    return cache.exportPayload;
  }
  if (cache.exportInFlight) return cache.exportInFlight;
  return startExportFetch(cache);
}

/** O(1) lookup into the cached export, for per-post routes (the thumbnail
 * proxy is hit once per card) that would otherwise scan every post. */
export async function getPostByShortcode(shortcode: string): Promise<Post | undefined> {
  const payload = await getExport();
  const cache = getCache();
  // getExport() can resolve with a payload a concurrent invalidation kept
  // out of the cache; only index (and cache the index for) the stored one.
  if (cache.exportPayload !== payload) return payload.posts.find((p) => p.shortcode === shortcode);
  if (!cache.postIndex || cache.postIndex.forSeq !== cache.exportSeq) {
    cache.postIndex = {
      forSeq: cache.exportSeq,
      byShortcode: new Map(payload.posts.map((p) => [p.shortcode, p])),
    };
  }
  return cache.postIndex.byShortcode.get(shortcode);
}

/** Digests of exactly the inputs computeThemes() and
 * computeVectorSpaceLayout() read, so a refetched /export that differs only
 * in fields they ignore doesn't trigger re-clustering or a UMAP run.
 *
 * themes: the embeddings fingerprint plus, per post in export order, its
 * shortcode, tags and categories (labels come from tags/categories).
 * vectorSpace: all of that plus what each point carries (title, media URLs,
 * whether there is a thumbnail and its cache-busting version).
 *
 * Both are null when the backend sent no embeddings fingerprint: nothing
 * then vouches for the vectors being unchanged, so only the same payload
 * (matching seq) counts as fresh. Keep these in step with what those two
 * functions read from a Post. */
function getDerivedSignatures(
  cache: AppCache,
  payload: ExportPayload
): { themes: string | null; vectorSpace: string | null } {
  if (cache.exportPayload === payload && cache.signatures?.forSeq === cache.exportSeq) {
    return cache.signatures;
  }
  const fingerprint = payload.embeddings_fingerprint;
  let result: { themes: string | null; vectorSpace: string | null } = { themes: null, vectorSpace: null };
  if (fingerprint) {
    const themesHash = createHash("sha1").update(fingerprint);
    const spaceHash = createHash("sha1").update(fingerprint);
    for (const post of payload.posts) {
      const themeInputs = JSON.stringify([post.shortcode, post.tags, post.category]);
      themesHash.update(themeInputs).update("\n");
      spaceHash
        .update(themeInputs)
        .update(JSON.stringify([post.title, post.media_urls, post.thumbnail ? thumbnailVersion(post) : null]))
        .update("\n");
    }
    result = { themes: themesHash.digest("hex"), vectorSpace: spaceHash.digest("hex") };
  }
  if (cache.exportPayload === payload) cache.signatures = { forSeq: cache.exportSeq, ...result };
  return result;
}

/** Every post's L2-normalized embedding, keyed by shortcode — fetched as a
 * binary blob from GET /embeddings, separately from /export. Only refetched
 * when the current export's embeddings_fingerprint differs from the one the
 * cached vectors were fetched against, so ordinary post mutations (which
 * refetch /export) don't re-download every vector. */
export async function getEmbeddings(forceRefresh = false): Promise<Map<string, Float32Array>> {
  const payload = await getExport(forceRefresh);
  const cache = getCache();
  const fingerprint = payload.embeddings_fingerprint ?? null;

  if (cache.embeddings && cache.embeddings.forExportFingerprint === fingerprint) {
    return cache.embeddings.index.vectors;
  }
  if (cache.embeddingsInFlight?.forExportFingerprint === fingerprint) {
    return (await cache.embeddingsInFlight.promise).vectors;
  }

  const promise = fetchEmbeddings();
  const inFlight = { forExportFingerprint: fingerprint, promise };
  cache.embeddingsInFlight = inFlight;
  try {
    const index = await promise;
    // Keyed by the export's fingerprint, not index.fingerprint: if a post was
    // re-embedded between the two fetches the blob is newer than the export,
    // and keying on the blob's own value would refetch on every call until
    // the export refreshed too.
    cache.embeddings = { index, forExportFingerprint: fingerprint };
    return index.vectors;
  } finally {
    if (cache.embeddingsInFlight === inFlight) cache.embeddingsInFlight = null;
  }
}

// v1 tag-frequency aggregation (src/lib/ideas.ts) — see that file for why
// this isn't real semantic dedup. themeId scopes counting to one theme's
// member posts; omitted/undefined scopes to the whole library.
export async function getIdeas(themeId?: string, forceRefresh = false): Promise<Idea[]> {
  const cache = getCache();
  const cacheKey = themeId ?? "";
  if (!forceRefresh && cache.ideas?.has(cacheKey)) {
    return cache.ideas.get(cacheKey)!;
  }

  const payload = await getExport(forceRefresh);
  let scopeShortcodes: string[] | undefined;
  if (themeId) {
    const { themes } = await getThemes(false);
    const theme = themes.find((t) => t.id === themeId);
    scopeShortcodes = theme?.microClusters.flatMap((mc) => mc.postShortcodes) ?? [];
  }

  const ideas = computeIdeas(payload.posts, { scopeShortcodes });
  if (!cache.ideas) cache.ideas = new Map();
  cache.ideas.set(cacheKey, ideas);
  return ideas;
}

export async function getThemes(
  forceRefresh = false
): Promise<{ themes: Theme[]; unclusteredShortcodes: string[] }> {
  const cache = getCache();
  const payload = await getExport(forceRefresh);
  const signature = getDerivedSignatures(cache, payload).themes;
  // Fresh when computed from this very payload, or from an earlier one whose
  // clustering inputs were identical (see getDerivedSignatures()).
  const cached = () => {
    if (forceRefresh || !cache.themes || !cache.unclusteredShortcodes) return null;
    const samePayload = cache.exportPayload === payload && cache.themesForSeq === cache.exportSeq;
    if (!samePayload && !(signature !== null && cache.themesSignature === signature)) return null;
    return { themes: cache.themes, unclusteredShortcodes: cache.unclusteredShortcodes };
  };

  const hit = cached();
  if (hit) return hit;

  const embeddings = await getEmbeddings(false);
  // Another caller may have computed them while we awaited the vectors.
  const raced = cached();
  if (raced) return raced;

  const { themes, unclusteredShortcodes } = computeThemes(payload.posts, embeddings);
  cache.themes = themes;
  cache.unclusteredShortcodes = unclusteredShortcodes;
  cache.themesComputedAt = new Date().toISOString();
  cache.themesForSeq = cache.exportPayload === payload ? cache.exportSeq : -1;
  cache.themesSignature = signature;
  return { themes, unclusteredShortcodes };
}

// UMAP is the expensive step (unlike the O(n^2) but much cheaper cosine
// clustering above), so its result is cached separately and, like themes,
// kept across invalidations for as long as its inputs are unchanged.
export async function getVectorSpace(forceRefresh = false): Promise<VectorSpacePoint[]> {
  const cache = getCache();
  // getExport(forceRefresh) is the one call that decides whether to hit the
  // backend; once its cache is populated, getThemes(false) reads straight
  // from it instead of triggering a second redundant fetch.
  const payload = await getExport(forceRefresh);
  const signature = getDerivedSignatures(cache, payload).vectorSpace;
  if (!forceRefresh && cache.vectorSpace) {
    const samePayload = cache.exportPayload === payload && cache.vectorSpaceForSeq === cache.exportSeq;
    if (samePayload || (signature !== null && cache.vectorSpaceSignature === signature)) {
      return cache.vectorSpace;
    }
  }

  const { themes } = await getThemes(false);
  const embeddings = await getEmbeddings(false);
  const points = computeVectorSpaceLayout(payload.posts, themes, embeddings);
  cache.vectorSpace = points;
  cache.vectorSpaceComputedAt = new Date().toISOString();
  cache.vectorSpaceForSeq = cache.exportPayload === payload ? cache.exportSeq : -1;
  cache.vectorSpaceSignature = signature;
  return points;
}

// Not touched by invalidateCache() — the changelog doesn't change when posts
// are mutated (reanalyze/mark-reviewed/update-post), it's independent,
// slow-changing data. Only invalidateReferenceData() (called by /api/refresh,
// i.e. "Rescan library") clears it.
export async function getChangelog(forceRefresh = false): Promise<ChangelogResponse> {
  const cache = getCache();
  if (!forceRefresh && cache.changelog) {
    return cache.changelog;
  }
  const payload = await fetchChangelog();
  cache.changelog = payload;
  cache.changelogFetchedAt = new Date().toISOString();
  return payload;
}

// Not touched by invalidateCache() — the canonical category taxonomy
// doesn't change when posts are mutated (reanalyze/mark-reviewed/
// update-post/delete), it's independent, slow-changing data (same rationale
// as getChangelog() above, and cleared the same way).
export async function getCategories(forceRefresh = false): Promise<CategoriesResponse> {
  const cache = getCache();
  if (!forceRefresh && cache.categories) {
    return cache.categories;
  }
  const payload = await fetchCategories();
  cache.categories = payload;
  cache.categoriesFetchedAt = new Date().toISOString();
  return payload;
}

/** Drops the cached /export (and the cheap ideas aggregation) so the next
 * read refetches. Themes and the vector-space layout are deliberately left in
 * place: getThemes()/getVectorSpace() revalidate them against the refetched
 * payload's input signatures and recompute only if those changed. */
export function invalidateCache(): void {
  const cache = getCache();
  cache.exportPayload = null;
  cache.exportFetchedAt = null;
  cache.exportFetchedAtMs = 0;
  cache.exportInFlight = null;
  cache.exportGeneration += 1;
  cache.postIndex = null;
  cache.signatures = null;
  cache.ideas = null;
}

/** Clears the changelog and category-taxonomy caches, which nothing else
 * ever refreshes. Called by /api/refresh alongside invalidateCache(). */
export function invalidateReferenceData(): void {
  const cache = getCache();
  cache.changelog = null;
  cache.changelogFetchedAt = null;
  cache.categories = null;
  cache.categoriesFetchedAt = null;
}

export function getCacheTimestamps(): {
  exportFetchedAt: string | null;
  themesComputedAt: string | null;
  vectorSpaceComputedAt: string | null;
} {
  const cache = getCache();
  return {
    exportFetchedAt: cache.exportFetchedAt,
    themesComputedAt: cache.themesComputedAt,
    vectorSpaceComputedAt: cache.vectorSpaceComputedAt,
  };
}
