import { SerendipidApiError } from "@/lib/apiClient";
import { getCacheTimestamps, getCategories, getExport } from "@/lib/cache";
import { filterPosts, languageOptions, toDisplayPost, unionWithCanonicalCategories } from "@/lib/posts";
import type { ClientPost } from "@/types/domain";
import BrowseFilters from "@/components/BrowseFilters";
import InfiniteFeed from "@/components/InfiniteFeed";

const PAGE_SIZE = 24;

interface BrowseData {
  posts: ClientPost[];
  total: number;
  categories: string[];
  languages: string[];
  collections: { id: string; name: string }[];
  // Set only when categoryMode is "exact" and that exact match came back
  // empty but a broader (union) match on the same categories wouldn't —
  // powers the "no exact matches, N posts include these categories
  // alongside others" hint. Null otherwise (including when exact match
  // already returned results — no need to nudge toward broadening).
  fallbackAnyCount: number | null;
  // When the cached /export behind this render was fetched (see the feed key).
  fetchedAt: string | null;
}

async function loadBrowseData(
  category: string[],
  categoryMode: "exact" | "any",
  language: string,
  collectionId: string,
  sort: string,
  dir: "asc" | "desc",
  importance: number[]
): Promise<BrowseData> {
  const [{ posts, collections }, { canonical }] = await Promise.all([getExport(), getCategories()]);

  const baseOptions = {
    language: language || undefined,
    collectionId: collectionId || undefined,
    sort: (sort === "importance" || sort === "recent" || sort === "post_date" ? sort : "date_saved") as
      | "recent"
      | "importance"
      | "date_saved"
      | "post_date",
    dir,
    importance,
  };

  const filtered = filterPosts(posts, collections, {
    ...baseOptions,
    category: category.length > 0 ? category : undefined,
    categoryMatch: categoryMode,
  });

  let fallbackAnyCount: number | null = null;
  if (category.length > 0 && categoryMode === "exact" && filtered.length === 0) {
    const broader = filterPosts(posts, collections, {
      ...baseOptions,
      category,
      categoryMatch: "any",
    });
    if (broader.length > 0) fallbackAnyCount = broader.length;
  }

  return {
    posts: filtered.slice(0, PAGE_SIZE).map((p) => toDisplayPost(p)),
    total: filtered.length,
    categories: unionWithCanonicalCategories(posts, canonical),
    languages: languageOptions(posts),
    collections: collections.map((c) => ({ id: c.id, name: c.name })),
    fallbackAnyCount,
    fetchedAt: getCacheTimestamps().exportFetchedAt,
  };
}

export default async function BrowsePage(props: PageProps<"/browse">) {
  const searchParams = await props.searchParams;
  // Repeated keys (?category=a&category=b): labels can contain commas, so
  // they're never packed into one comma-separated value.
  const rawCategory = searchParams.category;
  const category = (Array.isArray(rawCategory) ? rawCategory : rawCategory ? [rawCategory] : []).filter(Boolean);
  const categoryMode: "exact" | "any" =
    typeof searchParams.categoryMode === "string" && searchParams.categoryMode === "any" ? "any" : "exact";
  const language = typeof searchParams.language === "string" ? searchParams.language : "";
  const collection = typeof searchParams.collection === "string" ? searchParams.collection : "";
  const sort = typeof searchParams.sort === "string" ? searchParams.sort : "date_saved";
  const dir: "asc" | "desc" = searchParams.dir === "asc" ? "asc" : "desc";
  const importanceParam = typeof searchParams.importance === "string" ? searchParams.importance : "";
  const importance = importanceParam
    .split(",")
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v >= 1 && v <= 5);

  let data: BrowseData | null = null;
  let errorMessage: string | null = null;

  try {
    data = await loadBrowseData(category, categoryMode, language, collection, sort, dir, importance);
  } catch (err) {
    errorMessage =
      err instanceof SerendipidApiError ? err.message : "Something went wrong loading your library.";
  }

  return (
    <div data-ui="page" className="mx-auto max-w-6xl px-5 py-8">
      <div className="mb-6">
        <h1 data-ui="page-title" className="font-display font-semibold text-3xl">Browse</h1>
        <p data-ui="page-intro" className="mt-1 text-ink-muted text-sm">Filter by category, language, or collection.</p>
      </div>

      {data && (
        <div className="mb-6">
          <BrowseFilters
            categories={data.categories}
            languages={data.languages}
            collections={data.collections}
            category={category}
            categoryMode={categoryMode}
            language={language}
            collection={collection}
            sort={sort}
            dir={dir}
            importance={importance}
          />
        </div>
      )}

      {data && data.fallbackAnyCount != null && (
        <div data-ui="notice" data-tone="info" className="mb-6 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink-muted">
          No exact matches — {data.fallbackAnyCount} post{data.fallbackAnyCount === 1 ? "" : "s"} include{" "}
          {category.join(", ")} alongside other categories.{" "}
          <a
            href={`/browse?${new URLSearchParams([
              ...category.map((c): [string, string] => ["category", c]),
              ["categoryMode", "any"],
              ...(language ? [["language", language] as [string, string]] : []),
              ...(collection ? [["collection", collection] as [string, string]] : []),
              ...(sort !== "date_saved" ? [["sort", sort] as [string, string]] : []),
              ...(dir !== "desc" ? [["dir", dir] as [string, string]] : []),
              ...(importance.length > 0 ? [["importance", importance.join(",")] as [string, string]] : []),
            ]).toString()}`}
            className="font-bold text-coral-ink underline underline-offset-2 hover:opacity-80"
          >
            Show broader results
          </a>
        </div>
      )}

      {errorMessage && (
        <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
          {errorMessage}
        </div>
      )}

      {data && (
        <InfiniteFeed
          // InfiniteFeed keeps its own "loaded posts" state client-side for
          // pagination — without a key tied to the active filters, React
          // treats it as the same component instance across a filter change
          // (same position in the tree) and keeps the OLD state instead of
          // picking up the new initialPosts prop, which is exactly the
          // "filter changes the URL but not what's shown" bug. The key
          // forces a remount whenever the filter combination changes — and,
          // via fetchedAt (as on Home), whenever a router.refresh() after a
          // mutation renders from a refetched export.
          key={`${category.join("\u0000")}|${categoryMode}|${language}|${collection}|${sort}|${dir}|${importance.join(",")}|${data.fetchedAt ?? ""}`}
          initialPosts={data.posts}
          total={data.total}
          pageSize={PAGE_SIZE}
          params={{
            ...(category.length > 0 ? { category } : {}),
            ...(category.length > 0 && categoryMode === "any" ? { categoryMode } : {}),
            ...(language ? { language } : {}),
            ...(collection ? { collection } : {}),
            // /api/feed's own default is "recent" (shared with Home's feed,
            // which never sends a sort param at all) — not Browse's default
            // of "date_saved" — so this must always be sent explicitly
            // whenever it isn't literally "recent", or "Load more" pages
            // would silently fall back to the wrong sort.
            ...(sort !== "recent" ? { sort } : {}),
            ...(dir !== "desc" ? { dir } : {}),
            ...(importance.length > 0 ? { importance: importance.join(",") } : {}),
          }}
        />
      )}
    </div>
  );
}
