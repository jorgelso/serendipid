import { NextRequest, NextResponse } from "next/server";
import { addCreativeClaim } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Writes down what the owner likes, or answers a claim the app counted. */
export async function POST(request: NextRequest) {
  const { text, name, answer } = (await request.json().catch(() => null)) ?? {};
  const answered = typeof name === "string" && (answer === "yes" || answer === "no");
  if (!answered && (typeof text !== "string" || !text.trim())) {
    return NextResponse.json({ error: "Write what you like, or answer a claim." }, { status: 400 });
  }
  try {
    await addCreativeClaim(answered ? { name, answer } : { text });
    return NextResponse.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}
