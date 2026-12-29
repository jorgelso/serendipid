import { NextRequest, NextResponse } from "next/server";
import { sendPersonalFeedback } from "@/lib/personal";
import { errorResponse } from "@/lib/routeError";
import type { FeedbackBody } from "@/types/personal";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** One thing the owner did in the Life or Style section: a tick, a mark, an
 * answer, a note. The backend checks it and writes it where the next
 * research session reads it. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) ?? {};
  if ((body.section !== "life" && body.section !== "style") || typeof body.kind !== "string") {
    return NextResponse.json({ error: "Unknown kind of feedback." }, { status: 400 });
  }
  try {
    await sendPersonalFeedback({
      section: body.section,
      kind: body.kind as FeedbackBody["kind"],
      target: text(body.target),
      value: text(body.value),
      note: text(body.note),
    });
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
