import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/routeError";
import { atlasPosts, loadArchive } from "@/skins/atlas/server/archive";

// One month of the Atlas web style's Home, newest first (src/skins/atlas).
export async function GET(request: NextRequest) {
  const key = new URL(request.url).searchParams.get("m");
  try {
    const archive = await loadArchive();
    const month = archive.months.find((entry) => entry.key === key);
    if (!month) return NextResponse.json({ error: "There is no such month." }, { status: 404 });
    return NextResponse.json({ posts: await atlasPosts(month.posts.slice().reverse(), archive) });
  } catch (err) {
    return errorResponse(err);
  }
}
