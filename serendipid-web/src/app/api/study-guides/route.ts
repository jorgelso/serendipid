import { NextResponse } from "next/server";
import { fetchStudyGuides } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET() {
  try {
    const result = await fetchStudyGuides();
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
