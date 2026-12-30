import { NextRequest, NextResponse } from "next/server";
import { errorResponse } from "@/lib/routeError";
import { resolvePicks } from "@/skins/atlas/server/archive";

const MOST = 60;

// Finds the saves that the reasons of recommendations name, for the threads of
// the Atlas web style's Home. Reads only: a POST because the reasons are long.
export async function POST(request: NextRequest) {
  let reasons: unknown;
  try {
    reasons = (await request.json()).reasons;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const valid = (entry: unknown): entry is [string, string] => Array.isArray(entry) && entry.length === 2 && entry.every((part) => typeof part === "string");
  if (!Array.isArray(reasons) || reasons.length > MOST || !reasons.every(valid)) {
    return NextResponse.json({ error: "'reasons' must be a list of pairs." }, { status: 400 });
  }
  try {
    return NextResponse.json({ picks: await resolvePicks(reasons) });
  } catch (err) {
    return errorResponse(err);
  }
}
