import { NextRequest, NextResponse } from "next/server";
import { setCreativeAbout } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** What project ideas should know about the owner. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.text !== "string") {
    return NextResponse.json({ error: "'text' must be a string." }, { status: 400 });
  }
  try {
    await setCreativeAbout(body.text);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
