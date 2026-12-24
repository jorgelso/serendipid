import { NextRequest, NextResponse } from "next/server";
import { fetchEloquenceCandidates } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

// Preview for the admin panel's eloquence-scoring card: how many posts
// currently pass scripts/score_eloquence.py's criteria, before spending any
// LLM calls. `force=true` counts already-scored posts too (re-scoring).
export async function GET(request: NextRequest) {
  const force = request.nextUrl.searchParams.get("force") === "true";
  try {
    return NextResponse.json(await fetchEloquenceCandidates(force));
  } catch (err) {
    return errorResponse(err);
  }
}
