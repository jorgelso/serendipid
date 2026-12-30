import { NextRequest, NextResponse } from "next/server";
import { proxyPersonalFile } from "@/lib/personal";

// A picture of a product found for a piece of the buying list. The backend
// serves only pictures the research folder lists for that piece.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; name: string }> }) {
  const { id, name } = await params;
  try {
    return await proxyPersonalFile(["style", "pieces", id, "images", name]);
  } catch {
    return NextResponse.json({ error: "Backend unreachable." }, { status: 502 });
  }
}
