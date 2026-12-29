import { NextRequest, NextResponse } from "next/server";
import { getExport } from "@/lib/cache";
import { filterPosts, toDisplayPost } from "@/lib/posts";
import { errorResponse } from "@/lib/routeError";
import { loadShelf, parseTab } from "@/lib/shelves";

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 60;

// Powers Home's "recent" feed and Browse's filtered feed, both with
// client-side "Load more" pagination — the initial page (and every
// subsequent page) only ever fetches as many full post records (thumbnails
// included) as will actually be shown, so payload size never scales with
// total library size.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const offset = Math.max(0, Number(searchParams.get("offset") ?? 0) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(searchParams.get("limit") ?? DEFAULT_LIMIT) || DEFAULT_LIMIT));
  // Repeated keys (?category=a&category=b), never comma-joined: category
  // labels can contain commas ("art, design & photography").
  const categoryValues = searchParams.getAll("category").filter(Boolean);
  const category = categoryValues.length > 0 ? categoryValues : undefined;
  const categoryMatch = searchParams.get("categoryMode") === "any" ? "any" : "exact";
  const language = searchParams.get("language") || undefined;
  const collectionId = searchParams.get("collection") || undefined;
  const sortParam = searchParams.get("sort");
  const sort =
    sortParam === "importance" || sortParam === "date_saved" || sortParam === "post_date" ? sortParam : "recent";
  const dir = searchParams.get("dir") === "asc" ? "asc" : "desc";
  const importance = (searchParams.get("importance") || "")
    .split(",")
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v >= 1 && v <= 5);
  const eloquent = searchParams.get("eloquent") === "true";
  const tutorialParam = searchParams.get("tutorial");
  const tutorial = tutorialParam === "yes" || tutorialParam === "no" ? tutorialParam : undefined;
  const reviewedParam = searchParams.get("reviewed");
  const reviewed = reviewedParam === "yes" || reviewedParam === "no" ? reviewedParam : undefined;

  const shelf = searchParams.get("shelf");

  try {
    // /creativity's tabs. A shelf is its own list; the filters above don't
    // apply to it.
    if (shelf === "style" || shelf === "recommendation") {
      const { posts } = await loadShelf(shelf, parseTab(searchParams.get("kind")));
      return NextResponse.json({ posts: posts.slice(offset, offset + limit), total: posts.length, offset, limit });
    }

    const { posts, collections } = await getExport();

    const filtered = filterPosts(posts, collections, {
      category,
      categoryMatch,
      language,
      collectionId,
      sort,
      dir,
      importance,
      eloquent,
      tutorial,
      reviewed,
    });
    const total = filtered.length;
    const page = filtered.slice(offset, offset + limit).map((p) => toDisplayPost(p));

    return NextResponse.json({ posts: page, total, offset, limit });
  } catch (err) {
    return errorResponse(err);
  }
}
