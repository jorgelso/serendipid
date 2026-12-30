import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/routeError";
import { searchText, wordsMatch } from "@/skins/atlas/lib/words";
import { loadArchive } from "@/skins/atlas/server/archive";

// Which marks of the Atlas web style's ruler a search leaves lit: by month, the
// places of the matching saves, oldest first. Matches words; no model is used.
export async function GET(request: NextRequest) {
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim().toLowerCase();
  try {
    const months: Record<string, number[]> = {};
    let all = 0;
    if (query) {
      for (const { key, posts } of (await loadArchive()).months) {
        const lit = posts.flatMap((post, i) => (wordsMatch(searchText({ title: post.title, user: post.username, tags: post.tags, categories: post.category }), query) ? [i] : []));
        if (lit.length) months[key] = lit;
        all += lit.length;
      }
    }
    return NextResponse.json({ all, months });
  } catch (err) {
    return errorResponse(err);
  }
}
