import { NextRequest, NextResponse } from "next/server";
import { deletePost } from "@/lib/apiClient";
import { invalidateCache } from "@/lib/cache";
import { errorResponse } from "@/lib/routeError";

// Soft-deletes a post (backend sets is_hidden=1) — see deletePost()'s doc
// comment in apiClient.ts for the undo path.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ shortcode: string }> }
) {
  const { shortcode } = await params;

  try {
    const result = await deletePost(shortcode);
    invalidateCache();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
