import { NextRequest, NextResponse } from "next/server";
import { setCreativeLimit } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Changes the monthly spending limit of the Creativity section. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.usd !== "number") {
    return NextResponse.json({ error: "'usd' must be a number." }, { status: 400 });
  }
  try {
    await setCreativeLimit(body.usd);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
