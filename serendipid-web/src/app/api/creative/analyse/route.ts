import { NextRequest, NextResponse } from "next/server";
import { cancelCreativeAnalysis, startCreativeAnalysis } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Queues posts for analysis. An empty list continues a queue that stopped. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const shortcodes: unknown = body?.shortcodes;
  if (!Array.isArray(shortcodes) || !shortcodes.every((sc) => typeof sc === "string")) {
    return NextResponse.json({ error: "'shortcodes' must be a list of posts." }, { status: 400 });
  }
  try {
    return NextResponse.json(await startCreativeAnalysis(shortcodes, body.again === true));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Drops the posts that were not sent yet. */
export async function DELETE() {
  try {
    return NextResponse.json(await cancelCreativeAnalysis());
  } catch (err) {
    return errorResponse(err);
  }
}
