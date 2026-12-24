import { NextRequest, NextResponse } from "next/server";
import { updatePost, type PostEdits } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

export async function POST(request: NextRequest) {
  let body: { shortcode?: unknown } & PostEdits;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { shortcode, ...edits } = body;
  if (typeof shortcode !== "string" || !shortcode) {
    return NextResponse.json({ error: "A post 'shortcode' is required." }, { status: 400 });
  }

  try {
    const result = await updatePost(shortcode, edits);
    invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
