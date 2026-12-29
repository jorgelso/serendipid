import { NextRequest, NextResponse } from "next/server";
import { saveCreativeProject } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Keeps one idea of a round as a project. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!Number.isInteger(body?.round) || !Number.isInteger(body?.idea)) {
    return NextResponse.json({ error: "'round' and 'idea' are required." }, { status: 400 });
  }
  try {
    return NextResponse.json({ id: (await saveCreativeProject(body.round, body.idea)).id });
  } catch (err) {
    return errorResponse(err);
  }
}
