import { NextResponse } from "next/server";
import { fetchStudyGuideCollections } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET() {
  try {
    const result = await fetchStudyGuideCollections();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
