import { NextRequest, NextResponse } from "next/server";
import { proxyPersonalFile } from "@/lib/personal";

// A contact sheet of a saved post: the frames the Style records were made
// from. The backend refuses sheets of posts that may not be shown.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ shortcode: string; name: string }> }) {
  const { shortcode, name } = await params;
  try {
    return await proxyPersonalFile(["style", "frames", shortcode, name]);
  } catch {
    return NextResponse.json({ error: "Backend unreachable." }, { status: 502 });
  }
}
