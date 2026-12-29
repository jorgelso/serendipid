import { NextRequest, NextResponse } from "next/server";
import { startCreativeRound } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";
import type { CreativeWish } from "@/types/domain";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Starts writing project ideas: from chosen posts and a wish, or by changing an idea of an earlier round. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const change = body?.change;
  if (change ? !(Number.isInteger(change.round) && Number.isInteger(change.idea) && text(change.text).trim()) : !Array.isArray(body?.posts)) {
    return NextResponse.json({ error: "Choose posts, or say what to change." }, { status: 400 });
  }
  try {
    const wish = change
      ? { change: { round: change.round, idea: change.idea, text: change.text.trim() } }
      : {
          posts: (body.posts as Partial<CreativeWish["posts"][number]>[]).map((post) => ({
            shortcode: text(post?.shortcode),
            want: text(post?.want).trim(),
          })),
          brief: text(body.brief).trim(),
          limit: text(body.limit).trim(),
        };
    return NextResponse.json({ id: (await startCreativeRound(wish)).id });
  } catch (err) {
    return errorResponse(err);
  }
}
