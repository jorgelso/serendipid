import { NextResponse } from "next/server";
import { fetchEloquenceScoringStatus } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Polled by the admin panel while a scoring job runs. The job writes
// is_eloquent into `analyses` as it goes, so the cached /export payload
// (which feeds /eloquent) goes stale mid-run — invalidate whenever a poll
// sees more verdicts than the previous poll did, not just at completion, so
// the /eloquent feed picks up verdicts as they land rather than only after
// the last of a 1000-post run. Polls that observe no progress (including
// every poll after the job finished) leave the cache alone: each
// invalidation costs a full /export refetch.
let lastSeen: { jobId: string; verdicts: number } | null = null;

export async function GET() {
  try {
    const result = await fetchEloquenceScoringStatus();
    const job = result.data;
    if (job) {
      const verdicts = job.eloquent + job.not_eloquent;
      const previous = lastSeen?.jobId === job.id ? lastSeen.verdicts : 0;
      if (verdicts > previous) invalidateCache();
      lastSeen = { jobId: job.id, verdicts };
    }
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
