import { NextRequest, NextResponse } from "next/server";
import { createBoardSubcollection } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function POST(request: NextRequest, { params }: { params: Promise<{ boardId: string }> }) {
  const { boardId } = await params;
  let body: { name?: unknown; icon?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (typeof body.name !== "string" || !body.name.trim()) {
    return NextResponse.json({ error: "A subcollection 'name' is required." }, { status: 400 });
  }

  try {
    const sub = await createBoardSubcollection(
      boardId,
      body.name.trim(),
      typeof body.icon === "string" ? body.icon : undefined
    );
    return NextResponse.json({ success: true, data: sub });
  } catch (err) {
    return errorResponse(err);
  }
}
