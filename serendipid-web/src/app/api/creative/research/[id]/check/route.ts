import { NextRequest, NextResponse } from "next/server";
import { checkCreativeResearch } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Runs the second check of an answer that was saved without it. */
export async function POST(_request: NextRequest, { params }: RouteContext<"/api/creative/research/[id]/check">) {
  const { id } = await params;
  try {
    await checkCreativeResearch(Number(id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
