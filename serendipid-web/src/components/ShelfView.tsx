import { SerendipidApiError } from "@/lib/apiClient";
import { getCacheTimestamps } from "@/lib/cache";
import { loadShelf, type ShelfData } from "@/lib/shelves";
import type { RecommendationTab, Shelf } from "@/types/domain";
import InfiniteFeed from "./InfiniteFeed";
import RecommendationFilters from "./RecommendationFilters";
import ShelfSortNotice from "./ShelfSortNotice";

const PAGE_SIZE = 24;

/** The body of both /creativity tabs: the "not sorted yet" line, the kind
 * filter (recommendations only) and the posts. */
export default async function ShelfView({ shelf, kind }: { shelf: Shelf; kind?: RecommendationTab }) {
  let data: ShelfData;
  try {
    data = await loadShelf(shelf, kind);
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading these posts."}
      </div>
    );
  }

  const { posts, counts, unsorted, sorting, error } = data;
  return (
    <>
      <ShelfSortNotice
        key={`${unsorted}|${sorting}|${error ?? ""}`}
        unsorted={unsorted}
        sorting={sorting}
        sortError={error}
      />
      {shelf === "recommendation" && (
        <div className="mb-6 overflow-x-auto whitespace-nowrap">
          <RecommendationFilters kind={kind} counts={counts} />
        </div>
      )}
      {posts.length === 0 ? (
        <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted py-10 text-center">No posts here yet.</p>
      ) : (
        <InfiniteFeed
          // Remounts when the export or the shelf changed; see InfiniteFeed.
          key={`${shelf}|${kind ?? ""}|${posts.length}|${unsorted}|${getCacheTimestamps().exportFetchedAt ?? ""}`}
          initialPosts={posts.slice(0, PAGE_SIZE)}
          total={posts.length}
          pageSize={PAGE_SIZE}
          params={{ shelf, ...(kind ? { kind } : {}) }}
        />
      )}
    </>
  );
}
