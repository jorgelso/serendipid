"use client";

import { useEffect, useState } from "react";
import type { ClientPost } from "@/types/domain";
import MasonryGrid from "./MasonryGrid";
import PostCard from "./PostCard";

const PAGE_SIZE = 36;
// Matches /api/rediscovery's own ceiling.
const MAX_LIMIT = 120;

// The /rediscovery page's feed: old saves first (src/lib/recommendations.ts's
// scoreRediscovery). "Show more" asks for a longer list rather than a next
// page — the list is one ranked, de-duplicated pick, so a longer request is
// the same list continued.
export default function RediscoveryFeed() {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [posts, setPosts] = useState<ClientPost[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // Derived, same as RecommendationsRail: loading is "the limit we last
  // fetched for hasn't caught up to the one requested".
  const [loadedLimit, setLoadedLimit] = useState<number | null>(null);
  const loading = loadedLimit !== limit;

  useEffect(() => {
    let cancelled = false;

    fetch(`/api/rediscovery?limit=${limit}`)
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? "Couldn't load your older saves.");
        const shown: ClientPost[] = data.posts ?? [];
        setPosts(shown);
        setReasons(data.reasons ?? {});
        setError(null);
        setLoadedLimit(limit);
        // Tell the engine what was shown, so saves that keep being skipped
        // make room for others on later days. Best-effort.
        if (shown.length > 0) {
          fetch("/api/recommendations/impressions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ shortcodes: shown.map((p) => p.shortcode), surface: "rediscovery" }),
          }).catch(() => {});
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Couldn't load your older saves.");
        setLoadedLimit(limit);
      });

    return () => {
      cancelled = true;
    };
  }, [limit]);

  const canShowMore = !loading && posts.length >= limit && limit < MAX_LIMIT;

  return (
    <section>
      {error && <p data-ui="notice" data-tone="danger" className="text-sm text-danger">{error}</p>}

      {posts.length === 0 ? (
        loading ? (
          <p data-ui="notice" data-tone="info" className="text-sm text-ink-muted py-6 text-center">Looking through your older saves…</p>
        ) : (
          !error && <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted py-6 text-center">Nothing to rediscover yet.</p>
        )
      ) : (
        <MasonryGrid>
          {posts.map((post) => (
            <div key={post.shortcode} className="flex min-w-0 flex-col gap-1.5">
              {reasons[post.shortcode] && (
                <p data-ui="reason" className="truncate px-1 text-[11px] text-ink-muted" title={reasons[post.shortcode]}>
                  {reasons[post.shortcode]}
                </p>
              )}
              <PostCard post={post} />
            </div>
          ))}
        </MasonryGrid>
      )}

      {posts.length > 0 && (canShowMore || loading) && (
        <div className="mt-8 flex justify-center">
          <button data-ui="button" data-variant="secondary"
            type="button"
            disabled={loading}
            onClick={() => setLimit((current) => Math.min(MAX_LIMIT, current + PAGE_SIZE))}
            className="rounded-full border border-line bg-surface px-5 py-2 text-sm font-bold text-ink transition-colors hover:border-ink disabled:opacity-60"
          >
            {loading ? "Loading…" : "Show more"}
          </button>
        </div>
      )}
    </section>
  );
}
