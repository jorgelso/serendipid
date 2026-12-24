import { NextResponse } from "next/server";
import { checkEloquenceBatches } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Third batch-completion sweep, for the eloquence backfill's OpenAI Batch
// jobs (backend/core/eloquence_batch_processor.py) — distinct from
// /api/batches/check and /api/rescan-batches/check on purpose. A finished job
// here writes is_eloquent straight into `analyses`, which the cached /export
// payload (and so the /eloquent feed) reads — hence the invalidateCache()
// when anything was actually scored (the backend calls it `scored` here,
// `finalized` in the other two).
export async function POST() {
  try {
    const result = await checkEloquenceBatches();
    if ((result.scored?.length ?? 0) > 0) invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
