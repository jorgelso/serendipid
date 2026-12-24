import { NextRequest, NextResponse } from "next/server";
import { deleteFollowerSnapshot } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const snapshotId = Number(id);
  if (!Number.isInteger(snapshotId)) {
    return NextResponse.json({ error: "Invalid snapshot id." }, { status: 400 });
  }
  try {
    await deleteFollowerSnapshot(snapshotId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
