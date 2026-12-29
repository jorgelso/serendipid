import { NextRequest, NextResponse } from "next/server";
import { deleteCreativeClaim, updateCreativeClaim } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Changes the words or the answer; the backend checks the values. */
export async function PATCH(request: NextRequest, { params }: RouteContext<"/api/creative/taste/[id]">) {
  const { id } = await params;
  const { text, answer } = (await request.json().catch(() => null)) ?? {};
  try {
    await updateCreativeClaim(Number(id), { text, answer });
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext<"/api/creative/taste/[id]">) {
  const { id } = await params;
  try {
    await deleteCreativeClaim(Number(id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
