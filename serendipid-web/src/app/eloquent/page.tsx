import { SerendipidApiError } from "@/lib/apiClient";
import { getCacheTimestamps, getExport } from "@/lib/cache";
import { filterPosts, toDisplayPost } from "@/lib/posts";
import type { ClientPost } from "@/types/domain";
import Link from "next/link";
import EloquenceFilters from "@/components/EloquenceFilters";
import EloquentFeed from "@/components/EloquentFeed";

const PAGE_SIZE = 24;

interface EloquentData {
  posts: ClientPost[];
  total: number;
  fetchedAt: string | null;
}

type Reviewed = "" | "yes" | "no";

async function loadEloquentData(tutorial: "" | "yes" | "no", reviewed: Reviewed): Promise<EloquentData> {
  const { posts } = await getExport();

  const filtered = filterPosts(posts, [], {
    sort: "recent",
    eloquent: true,
    tutorial: tutorial || undefined,
    reviewed: reviewed || undefined,
  });

  return {
    posts: filtered.slice(0, PAGE_SIZE).map((p) => toDisplayPost(p)),
    total: filtered.length,
    fetchedAt: getCacheTimestamps().exportFetchedAt,
  };
}

export default async function EloquentPage(props: PageProps<"/eloquent">) {
  const searchParams = await props.searchParams;
  const tutorialParam = typeof searchParams.tutorial === "string" ? searchParams.tutorial : "";
  const tutorial = tutorialParam === "yes" || tutorialParam === "no" ? tutorialParam : "";
  const reviewedParam = typeof searchParams.reviewed === "string" ? searchParams.reviewed : "";
  const reviewed: Reviewed = reviewedParam === "yes" || reviewedParam === "no" ? reviewedParam : "";

  let data: EloquentData | null = null;
  let errorMessage: string | null = null;

  try {
    data = await loadEloquentData(tutorial, reviewed);
  } catch (err) {
    errorMessage =
      err instanceof SerendipidApiError ? err.message : "Something went wrong loading eloquent posts.";
  }

  return (
    <div data-ui="page" className="mx-auto max-w-6xl px-5 py-8">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 data-ui="page-title" className="font-display font-semibold text-3xl">Eloquent</h1>
          <p data-ui="page-intro" className="mt-1 text-ink-muted text-sm">
            Posts judged eloquent in the oratory sense — clear, well-spoken, and rhetorically skilled,
            independent of topic. Filter between speeches/commentary and tutorial-style delivery, and
            approve, reject or ignore (neither) each card so new scoring runs don&rsquo;t mix into what you&rsquo;ve already checked.
          </p>
        </div>
        <Link data-ui="button" data-variant="quiet"
          href="/eloquent/overrides"
          className="shrink-0 mt-1 text-sm text-ink-muted hover:text-coral-ink transition-colors whitespace-nowrap"
        >
          Review overrides <span data-ui="glyph" data-glyph="arrow" aria-hidden="true">→</span>
        </Link>
      </div>

      <div className="mb-6">
        <EloquenceFilters tutorial={tutorial} reviewed={reviewed} />
      </div>

      {errorMessage && (
        <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
          {errorMessage}
        </div>
      )}

      {data && data.total === 0 && (
        <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted py-10 text-center">
          {reviewed === "no"
            ? "Nothing left to review — every eloquent post here has been approved."
            : "No eloquent posts found for this filter yet."}
        </p>
      )}

      {data && data.total > 0 && (
        <EloquentFeed
          // Same remount trick as /browse — see its comment. The key is on
          // EloquentFeed itself, not just its inner InfiniteFeed, so a
          // remount also resets the selection and removed-card bookkeeping
          // that only make sense against the list they were built from.
          key={`eloquent|${tutorial}|${reviewed}|${data.fetchedAt ?? ""}`}
          initialPosts={data.posts}
          total={data.total}
          pageSize={PAGE_SIZE}
          params={{
            eloquent: "true",
            ...(tutorial ? { tutorial } : {}),
            ...(reviewed ? { reviewed } : {}),
          }}
          hidesApproved={reviewed === "no"}
        />
      )}
    </div>
  );
}
