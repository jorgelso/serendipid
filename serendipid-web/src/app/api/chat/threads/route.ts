import { NextResponse } from "next/server";
import { createChatThread, fetchChatThreads } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET() {
  try {
    const result = await fetchChatThreads();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST() {
  try {
    const result = await createChatThread();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
