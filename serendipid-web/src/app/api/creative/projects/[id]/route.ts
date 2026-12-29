import { NextRequest, NextResponse } from "next/server";
import { deleteCreativeProject, updateCreativeProject } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Changes the title, status or notes; the backend checks the values. */
export async function PATCH(request: NextRequest, { params }: RouteContext<"/api/creative/projects/[id]">) {
  const { id } = await params;
  const { title, status, notes } = (await request.json().catch(() => null)) ?? {};
  try {
    await updateCreativeProject(Number(id), { title, status, notes });
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext<"/api/creative/projects/[id]">) {
  const { id } = await params;
  try {
    await deleteCreativeProject(Number(id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
