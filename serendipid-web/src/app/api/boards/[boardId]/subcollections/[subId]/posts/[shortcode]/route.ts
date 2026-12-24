import { NextRequest, NextResponse } from "next/server";
import { addPostToSubcollection, removePostFromSubcollection } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; subId: string; shortcode: string }> }
) {
  const { boardId, subId, shortcode } = await params;
  try {
    const sub = await addPostToSubcollection(boardId, subId, shortcode);
    return NextResponse.json({ success: true, data: sub });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; subId: string; shortcode: string }> }
) {
  const { boardId, subId, shortcode } = await params;
  try {
    const sub = await removePostFromSubcollection(boardId, subId, shortcode);
    return NextResponse.json({ success: true, data: sub });
  } catch (err) {
    return errorResponse(err);
  }
}
