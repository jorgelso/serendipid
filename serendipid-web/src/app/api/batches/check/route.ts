import { NextResponse } from "next/server";
import { checkBatches } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Manually trigger the backend's batch-completion sweep (ANALYSIS_MODE=batch,
// see backend/core/batch_processor.py). The backend also checks once on its
// own startup; this is the on-demand path since there's no periodic polling.
// A finalized job means a new post landed in `analyses`, so the cached
// /export is stale.
export async function POST() {
  try {
    const result = await checkBatches();
    if ((result.finalized?.length ?? 0) > 0) invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
