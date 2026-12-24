import { NextRequest, NextResponse } from "next/server";
import { addPostToBoard, removePostFromBoard } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; shortcode: string }> }
) {
  const { boardId, shortcode } = await params;
  try {
    const board = await addPostToBoard(boardId, shortcode);
    return NextResponse.json({ success: true, data: board });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ boardId: string; shortcode: string }> }
) {
  const { boardId, shortcode } = await params;
  try {
    const board = await removePostFromBoard(boardId, shortcode);
    return NextResponse.json({ success: true, data: board });
  } catch (err) {
    return errorResponse(err);
  }
}
