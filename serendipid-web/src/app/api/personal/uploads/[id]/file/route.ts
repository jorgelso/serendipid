import { NextRequest, NextResponse } from "next/server";
import { proxyPersonalFile } from "@/lib/personal";

// An uploaded picture. The browser only sees this app's origin; src/proxy.ts
// has already checked the session before this runs.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    return await proxyPersonalFile(["uploads", id, "file"]);
  } catch {
    return NextResponse.json({ error: "Backend unreachable." }, { status: 502 });
  }
}
