import { NextRequest, NextResponse } from "next/server";
import { sendChatMessage } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  let message: unknown;
  try {
    ({ message } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (typeof message !== "string" || !message.trim()) {
    return NextResponse.json({ error: "A non-empty 'message' is required." }, { status: 400 });
  }

  try {
    const result = await sendChatMessage(id, message);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
