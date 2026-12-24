import { NextRequest, NextResponse } from "next/server";
import { fetchFollowerComparison } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET(request: NextRequest) {
  const oldId = Number(request.nextUrl.searchParams.get("old_id"));
  const newId = Number(request.nextUrl.searchParams.get("new_id"));
  if (!Number.isInteger(oldId) || !Number.isInteger(newId) || oldId <= 0 || newId <= 0) {
    return NextResponse.json({ error: "old_id and new_id are required." }, { status: 400 });
  }
  try {
    return NextResponse.json({ success: true, data: await fetchFollowerComparison(oldId, newId) });
  } catch (err) {
    return errorResponse(err);
  }
}
