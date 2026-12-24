import { NextRequest, NextResponse } from "next/server";
import { fetchStudyGuideAsset } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const { body, contentType } = await fetchStudyGuideAsset(id, "pdf");
    return new NextResponse(body, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
