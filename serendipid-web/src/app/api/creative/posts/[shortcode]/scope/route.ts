import { NextRequest, NextResponse } from "next/server";
import { setCreativeScope } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** The owner's decision whether a post belongs in the Library. */
export async function POST(request: NextRequest, { params }: RouteContext<"/api/creative/posts/[shortcode]/scope">) {
  const { shortcode } = await params;
  const body = await request.json().catch(() => null);
  if (typeof body?.inScope !== "boolean") {
    return NextResponse.json({ error: "'inScope' must be true or false." }, { status: 400 });
  }
  try {
    await setCreativeScope(shortcode, body.inScope);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
