import { NextRequest, NextResponse } from "next/server";
import { fetchInstagramExportJob } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

// Poll target for /import's live status view — job status + log_tail.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await params;
  try {
    const job = await fetchInstagramExportJob(jobId);
    return NextResponse.json({ data: job });
  } catch (err) {
    return errorResponse(err);
  }
}
