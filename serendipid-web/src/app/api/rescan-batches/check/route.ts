import { NextResponse } from "next/server";
import { checkRescanBatches } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Manually trigger the backend's rescan-pipeline batch-completion sweep
// (ANALYSIS_MODE=batch, see backend/core/rescan_batch_processor.py) — a
// separate check from /api/batches/check's first-analysis equivalent. The
// backend also checks once on its own startup; this is the on-demand path.
// A finalized job rewrote a post's analysis, so the cached /export is stale.
export async function POST() {
  try {
    const result = await checkRescanBatches();
    if ((result.finalized?.length ?? 0) > 0) invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
