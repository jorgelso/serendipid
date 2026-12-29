import { NextRequest, NextResponse } from "next/server";
import { setCreativeWrong } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Marks one statement of a post as wrong, or takes that back. */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/creative/posts/[shortcode]/wrong">) {
  const { shortcode } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.kind !== "string" || typeof body.text !== "string" || typeof body.wrong !== "boolean") {
    return NextResponse.json({ error: "'kind', 'text' and 'wrong' are required." }, { status: 400 });
  }
  try {
    await setCreativeWrong(shortcode, body.kind, body.text, body.wrong);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
