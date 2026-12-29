import { NextRequest, NextResponse } from "next/server";
import { proxyPersonalFile } from "@/lib/personal";

// A real picture of an outfit: a photo found to show it, or a frame of a saved
// look it comes from. The backend serves only pictures the research folder
// lists, and refuses frames of posts that may not be shown.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params;
  try {
    return await proxyPersonalFile(["style", "outfits", id, "photos", name]);
  } catch {
    return NextResponse.json({ error: "Backend unreachable." }, { status: 502 });
  }
}
