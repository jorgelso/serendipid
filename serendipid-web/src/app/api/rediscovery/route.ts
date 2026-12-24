import { NextRequest, NextResponse } from "next/server";
import { getExport } from "@/lib/cache";
import { toDisplayPost } from "@/lib/posts";
import { getRecommendations } from "@/lib/recommendations";
import type { Post, RecommendationsResponse } from "@/types/domain";
import { errorResponse } from "@/lib/routeError";

const DEFAULT_LIMIT = 36;
const MAX_LIMIT = 120;

// The /rediscovery feed — old saves first, see scoreRediscovery() in
// src/lib/recommendations.ts. Read-only: no invalidateCache() here.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(searchParams.get("limit") ?? DEFAULT_LIMIT) || DEFAULT_LIMIT));

  try {
    const result = await getRecommendations("rediscovery", limit);
    const { posts } = await getExport();
    const byShortcode = new Map(posts.map((p) => [p.shortcode, p]));

    const hydrated = result.items
      .map((item) => byShortcode.get(item.shortcode))
      .filter((p): p is Post => Boolean(p))
      .map((p) => toDisplayPost(p));

    const response: RecommendationsResponse = {
      success: true,
      strategy: "rediscovery",
      coldStart: result.coldStart,
      count: hydrated.length,
      posts: hydrated,
      reasons: Object.fromEntries(result.items.map((item) => [item.shortcode, item.reason])),
    };
    return NextResponse.json(response);
  } catch (err) {
    return errorResponse(err);
  }
}
