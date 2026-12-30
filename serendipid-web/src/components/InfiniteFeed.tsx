"use client";

import { useState } from "react";
import type { ClientPost } from "@/types/domain";
import PostCard from "./PostCard";
import MasonryGrid from "./MasonryGrid";

interface InfiniteFeedProps {
  initialPosts: ClientPost[];
  total: number;
  pageSize: number;
  // Extra query params (category/collection filters) forwarded to /api/feed
  // when loading further pages, so "Load more" respects active filters.
  params?: Record<string, string | string[]>;
  // Multi-select passthrough to PostCard, owned by the caller (e.g.
  // EloquentFeed.tsx) — selection state has to survive "Load more" adding
  // fresh posts, so it can't live inside this component's own state.
  selectable?: boolean;
  selectedShortcodes?: Set<string>;
  onToggleSelect?: (shortcode: string) => void;
  // Passthrough to PostCard's per-card Approve/Reject review (/eloquent).
  eloquenceReview?: {
    onApproved: (shortcode: string) => void;
    onRejected: (shortcode: string) => void;
    onIgnored: (shortcode: string) => void;
  };
  // How many already-loaded posts have since dropped out of the server-side
  // list (rejected, or approved while the "Unreviewed" filter is on). They
  // stay in `posts` (the card hides itself, or is listed in
  // hiddenShortcodes) but must not count toward the next page's offset, or
  // "Load more" skips that many posts. `total` is the count from before
  // they left, so `posts.length < total` and the "N left" label stay right
  // without adjusting for them.
  removedCount?: number;
  // Loaded posts to stop rendering (bulk "mark as not eloquent"). The caller
  // must count each of them in removedCount as well.
  hiddenShortcodes?: Set<string>;
}

// `initialPosts` only seeds the state: later pages are appended client-side,
// so a re-render with new props is ignored by design. Callers that need the
// feed to restart (filters changed, or a router.refresh() after the export
// was refetched) do it by changing this component's `key`.

export default function InfiniteFeed({
  initialPosts,
  total,
  pageSize,
  params = {},
  selectable,
  selectedShortcodes,
  onToggleSelect,
  eloquenceReview,
  removedCount = 0,
  hiddenShortcodes,
}: InfiniteFeedProps) {
  const [posts, setPosts] = useState(initialPosts);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasMore = posts.length < total;

  async function loadMore() {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({
        offset: String(posts.length - removedCount),
        limit: String(pageSize),
      });
      // Array values become repeated keys (?category=a&category=b), so
      // labels containing commas survive the round trip.
      for (const [key, value] of Object.entries(params)) {
        for (const v of Array.isArray(value) ? value : [value]) query.append(key, v);
      }
      const res = await fetch(`/api/feed?${query.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't load more posts.");
      // The underlying export cache can be invalidated (reanalyze/mark-reviewed/
      // update-post/refresh) between the initial page load and a "load more"
      // click, shifting offsets — that can hand back a post already in `prev`.
      // Dedupe by shortcode so React never sees two siblings with the same key.
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.shortcode));
        const fresh = (data.posts as ClientPost[]).filter((p) => !seen.has(p.shortcode));
        return [...prev, ...fresh];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load more posts.");
    } finally {
      setLoading(false);
    }
  }

  const visiblePosts = hiddenShortcodes ? posts.filter((p) => !hiddenShortcodes.has(p.shortcode)) : posts;

  if (visiblePosts.length === 0 && !hasMore) {
    return (
      <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted py-10 text-center">Nothing here yet.</p>
    );
  }

  return (
    <div>
      <MasonryGrid>
        {visiblePosts.map((post) => (
          <PostCard
            key={post.shortcode}
            post={post}
            selectable={selectable}
            selected={selectedShortcodes?.has(post.shortcode)}
            onToggleSelect={onToggleSelect ? () => onToggleSelect(post.shortcode) : undefined}
            eloquenceReview={eloquenceReview}
          />
        ))}
      </MasonryGrid>

      {error && <p data-ui="notice" data-tone="danger" className="mt-4 text-sm text-danger text-center">{error}</p>}

      {hasMore && (
        <div className="mt-6 flex justify-center">
          <button data-ui="button" data-variant="primary"
            onClick={loadMore}
            disabled={loading}
            className="rounded-full bg-ink text-bg font-display font-semibold text-sm px-6 py-2.5 hover:opacity-85 transition-opacity disabled:opacity-50"
          >
            {loading ? "Loading…" : `Show more (${total - posts.length} left)`}
          </button>
        </div>
      )}
    </div>
  );
}
