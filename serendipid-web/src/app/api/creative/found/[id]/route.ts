import { NextRequest, NextResponse } from "next/server";
import { answerCreativeFind } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Keeps a find, dismisses it, or takes the answer back (null). */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/creative/found/[id]">) {
  const { id } = await params;
  const { answer } = (await request.json().catch(() => null)) ?? {};
  if (answer !== "kept" && answer !== "dismissed" && answer !== null) {
    return NextResponse.json({ error: "'answer' must be kept, dismissed or null." }, { status: 400 });
  }
  try {
    await answerCreativeFind(Number(id), answer);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
