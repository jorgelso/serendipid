import { NextRequest, NextResponse } from "next/server";
import { setCreativeReference } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** The owner marks a post as a reference, or takes the mark off. */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/creative/posts/[shortcode]/reference">) {
  const { shortcode } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.reference !== "boolean") {
    return NextResponse.json({ error: "'reference' must be true or false." }, { status: 400 });
  }
  try {
    await setCreativeReference(shortcode, body.reference);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
