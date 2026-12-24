import { NextRequest, NextResponse } from "next/server";
import { getIdeas } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Usually a pure read — getIdeas() derives from the cached /export payload
// (see src/lib/ideas.ts's v1 tag-frequency note) — but a cold or invalidated
// cache refetches it, so backend errors are mapped like every other route.
export async function GET(request: NextRequest) {
  const themeId = request.nextUrl.searchParams.get("themeId") ?? undefined;
  try {
    const ideas = await getIdeas(themeId);
    return NextResponse.json({ success: true, count: ideas.length, data: ideas });
  } catch (err) {
    return errorResponse(err);
  }
}
