import { NextRequest, NextResponse } from "next/server";
import { logRecommendationImpressions } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

const MAX_SHORTCODES = 150;

// Records which posts the Home rail or the rediscovery page just showed, so the engine can demote
// ones that keep appearing without being opened (src/lib/recommendations.ts).
// No invalidateCache() — an impression never changes post data.
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const raw = (body as { shortcodes?: unknown } | null)?.shortcodes;
  const surface = (body as { surface?: unknown } | null)?.surface === "rediscovery" ? "rediscovery" : "home";
  if (!Array.isArray(raw)) {
    return NextResponse.json({ error: "shortcodes must be an array" }, { status: 400 });
  }
  const shortcodes = raw.filter((s): s is string => typeof s === "string" && s.length > 0).slice(0, MAX_SHORTCODES);
  if (shortcodes.length === 0) return NextResponse.json({ success: true, recorded: 0 });

  try {
    return NextResponse.json(await logRecommendationImpressions(shortcodes, surface));
  } catch (err) {
    return errorResponse(err);
  }
}
