import { NextResponse } from "next/server";
import { getExport, getThemes, invalidateCache, invalidateReferenceData } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Invalidates and eagerly re-fetches/recomputes (rather than just clearing)
// so a misconfigured backend (down, wrong key) surfaces immediately in this
// response instead of silently appearing on the next page load. One /export
// fetch: getThemes() reads the payload getExport() just cached, and only
// re-clusters if the refetched library differs in what clustering reads.
// Also the only place the changelog/category caches are ever cleared.
export async function POST() {
  invalidateCache();
  invalidateReferenceData();
  try {
    const exportPayload = await getExport();
    const { themes } = await getThemes();
    return NextResponse.json({
      refreshedAt: new Date().toISOString(),
      postCount: exportPayload.posts.length,
      themeCount: themes.length,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
