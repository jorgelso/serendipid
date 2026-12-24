import { NextRequest, NextResponse } from "next/server";
import { startEloquenceScoring } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

// Kicks off a backend background job scoring the hand-picked candidates in
// `shortcodes`. Returns immediately; progress is polled via
// /api/eloquence-scoring/status, which is also where the cache gets
// invalidated once the job has actually written verdicts.
export async function POST(request: NextRequest) {
  let body: { shortcodes?: unknown; force?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { shortcodes } = body;
  if (!Array.isArray(shortcodes) || shortcodes.length === 0 || !shortcodes.every((s) => typeof s === "string")) {
    return NextResponse.json({ error: "A non-empty 'shortcodes' array is required." }, { status: 400 });
  }

  try {
    const result = await startEloquenceScoring({ shortcodes, force: body.force === true });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
