import type { ClientPost, RecommendationTab, Shelf, ShelfEntry } from "@/types/domain";
import { fetchShelves } from "./apiClient";
import { getExport } from "./cache";
import { sortPostsByDateSaved, toDisplayPost } from "./posts";

export const RECOMMENDATION_TABS: RecommendationTab[] = ["movie", "show", "anime", "video", "substack", "book", "other"];

export function parseTab(value: unknown): RecommendationTab | undefined {
  return RECOMMENDATION_TABS.find((tab) => tab === value);
}

// The backend files everything but movies, shows and anime under "other", with
// a medium. These mediums are common enough for a tab of their own.
const MEDIUM_TABS: Record<string, RecommendationTab> = { youtube: "video", substack: "substack", book: "book" };

function tabFor({ kind, medium }: ShelfEntry): RecommendationTab | null {
  return kind === "other" ? MEDIUM_TABS[medium ?? ""] ?? "other" : kind;
}

function labelFor(entry: ShelfEntry): string | undefined {
  const word = entry.kind === "other" ? entry.medium ?? "other" : entry.kind;
  if (!word) return undefined;
  return word === "youtube" ? "YouTube" : word[0].toUpperCase() + word.slice(1);
}

export interface ShelfData {
  // Newest saved first, ready for the browser.
  posts: ClientPost[];
  // Posts per tab on the whole shelf, whatever `tab` was asked for.
  counts: Record<RecommendationTab, number>;
  unsorted: number;
  sorting: boolean;
  error: string | null;
}

/** One shelf of /creativity, joined with the cached export. Shared by the
 * pages and /api/feed so "Show more" continues the same list. The shelves
 * themselves are not cached: it is a small local query, and a finished sort
 * must show at once. */
export async function loadShelf(shelf: Shelf, tab?: RecommendationTab): Promise<ShelfData> {
  const [{ posts }, shelves] = await Promise.all([getExport(), fetchShelves()]);
  const entries = new Map(shelves.shelves.filter((e) => e.shelf === shelf).map((e) => [e.shortcode, e]));

  const counts = { movie: 0, show: 0, anime: 0, video: 0, substack: 0, book: 0, other: 0 };
  const onShelf: ClientPost[] = [];
  for (const post of sortPostsByDateSaved(posts.filter((p) => entries.has(p.shortcode)))) {
    const entry = entries.get(post.shortcode)!;
    const own = tabFor(entry);
    if (own) counts[own] += 1;
    if (!tab || own === tab) onShelf.push({ ...toDisplayPost(post), shelf_label: labelFor(entry) });
  }
  const { unsorted, sorting, error } = shelves;
  return { posts: onShelf, counts, unsorted, sorting, error };
}
