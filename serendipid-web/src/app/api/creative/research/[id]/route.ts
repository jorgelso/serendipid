import { NextRequest, NextResponse } from "next/server";
import { deleteCreativeResearch } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function DELETE(_request: NextRequest, { params }: RouteContext<"/api/creative/research/[id]">) {
  const { id } = await params;
  try {
    await deleteCreativeResearch(Number(id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
