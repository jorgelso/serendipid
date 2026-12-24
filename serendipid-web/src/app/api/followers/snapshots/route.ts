import { NextRequest, NextResponse } from "next/server";
import { fetchFollowerSnapshots, uploadFollowerSnapshots } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

export async function GET() {
  try {
    return NextResponse.json({ success: true, data: await fetchFollowerSnapshots() });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  let body: { files?: unknown; taken_at?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (!Array.isArray(body.files) || body.files.length === 0) {
    return NextResponse.json({ error: "No files uploaded." }, { status: 400 });
  }
  const files = body.files.map((f: { filename?: unknown; data?: unknown }) => ({
    filename: typeof f?.filename === "string" ? f.filename : "export.json",
    data: f?.data,
  }));
  try {
    const created = await uploadFollowerSnapshots(
      files,
      typeof body.taken_at === "string" ? body.taken_at : undefined
    );
    return NextResponse.json({ success: true, data: created });
  } catch (err) {
    return errorResponse(err);
  }
}
