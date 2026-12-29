import { NextRequest, NextResponse } from "next/server";
import { setCreativeUseBoards } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Whether moodboards count for the order of "Found for you". */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.use !== "boolean") {
    return NextResponse.json({ error: "'use' must be true or false." }, { status: 400 });
  }
  try {
    await setCreativeUseBoards(body.use);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
