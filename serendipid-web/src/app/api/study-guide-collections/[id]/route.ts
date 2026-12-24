import { NextRequest, NextResponse } from "next/server";
import { deleteStudyGuideCollection, fetchStudyGuideCollection } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const result = await fetchStudyGuideCollection(id);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const result = await deleteStudyGuideCollection(id);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
