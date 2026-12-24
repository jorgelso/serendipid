import { NextResponse } from "next/server";
import { fetchVisionFailedPosts } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

// Posts saved without a (complete) visual analysis because the vision step
// failed — powers the "Vision failed" panel on /admin. Not routed through
// cache.ts: a rescan clears the flag, and the panel has to show that at once.
export async function GET() {
  try {
    return NextResponse.json(await fetchVisionFailedPosts());
  } catch (err) {
    return errorResponse(err);
  }
}
