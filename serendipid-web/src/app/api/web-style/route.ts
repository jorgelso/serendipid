import { NextResponse, type NextRequest } from "next/server";
import { isWebStyle, WEB_STYLE_COOKIE, WEB_STYLE_IDS, type WebStyleId } from "@/skins/styles";

// The longest a browser keeps a cookie.
const MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

function remember(res: NextResponse, style: WebStyleId) {
  res.cookies.set(WEB_STYLE_COOKIE, style, { path: "/", sameSite: "lax", maxAge: MAX_AGE_SECONDS });
  return res;
}

/** Keeps the chosen web style for this browser. Body: `{ "style": "atlas" }`. */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const style = body && typeof body === "object" ? (body as { style?: unknown }).style : undefined;
  if (!isWebStyle(style)) {
    return NextResponse.json({ error: `Unknown web style. Known: ${WEB_STYLE_IDS.join(", ")}.` }, { status: 400 });
  }
  return remember(NextResponse.json({ style }), style);
}

/** `?set=pulse` chooses a style without the picker and goes to Settings: the
 * way back when a style fails to draw. Without `set` it says what is chosen. */
export async function GET(request: NextRequest) {
  const wanted = request.nextUrl.searchParams.get("set");
  if (isWebStyle(wanted)) {
    return remember(NextResponse.redirect(new URL("/settings", request.url)), wanted);
  }
  return NextResponse.json({
    style: request.cookies.get(WEB_STYLE_COOKIE)?.value ?? null,
    known: WEB_STYLE_IDS,
  });
}
