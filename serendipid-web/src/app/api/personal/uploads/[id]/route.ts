import { NextRequest, NextResponse } from "next/server";
import { changeStyleUpload, removeStyleUpload } from "@/lib/personal";
import { errorResponse } from "@/lib/routeError";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const { note, source, kind } = (await request.json().catch(() => null)) ?? {};
  try {
    await changeStyleUpload(id, {
      note: typeof note === "string" ? note : undefined,
      source: typeof source === "string" ? source : undefined,
      kind: kind === "reference" || kind === "own" ? kind : undefined,
    });
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    await removeStyleUpload(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
