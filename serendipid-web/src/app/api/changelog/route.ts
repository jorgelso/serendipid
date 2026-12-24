import { NextResponse } from "next/server";
import { getChangelog } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Powers the "N versions behind" badges and their what-changed popup on
// reels analyzed under an older pipeline version — see CURRENT_ANALYSIS_VERSION
// in backend/core/database.py.
export async function GET() {
  try {
    const changelog = await getChangelog();
    return NextResponse.json(changelog);
  } catch (err) {
    return errorResponse(err);
  }
}
