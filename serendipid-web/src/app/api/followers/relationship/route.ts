import { NextRequest, NextResponse } from "next/server";
import { fetchFollowerRelationship } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET(request: NextRequest) {
  const followersId = Number(request.nextUrl.searchParams.get("followers_id")) || undefined;
  const followingId = Number(request.nextUrl.searchParams.get("following_id")) || undefined;
  try {
    return NextResponse.json({
      success: true,
      data: await fetchFollowerRelationship(followersId, followingId),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
