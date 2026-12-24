import { NextRequest, NextResponse } from "next/server";
import { getPostByShortcode } from "@/lib/cache";
import { parseImageDataUri, resolveThumbnailUrl } from "@/lib/posts";
import { errorResponse } from "@/lib/routeError";

// Post.thumbnail can be a data: URI with the image inlined as base64 (some
// backends store it that way rather than a /static/... path) — see
// resolveThumbnailUrl's doc comment. Embedding that string directly in a
// page's props (as the /space view briefly did for every one of its points)
// balloons the payload to tens of MB; this route is the fix, giving every
// point a short, cacheable URL instead. /space's points carry
// `/api/thumbnail/{shortcode}` and the actual bytes are only resolved here,
// on request, per-image. Feed/search payloads do the same for any post whose
// thumbnail is a data: URI (resolveThumbnailUrl in src/lib/posts.ts).
//
// parseImageDataUri() (shared with resolveThumbnailUrl, so a URL only points
// here when this route can answer it) accepts base64 data URIs of real raster
// image types only; nosniff keeps a browser from reinterpreting the bytes.

// Every page sits behind the WEB_PASSWORD session, so responses are private.
// Callers that build the URL with thumbnailProxyUrl() append ?v=<updated_at>,
// which changes on re-analysis, so that copy can be kept for a long time; a
// bare URL (boards, chat sources) has nothing to bust it and gets a short one.
const VERSIONED_CACHE_CONTROL = "private, max-age=2592000, immutable";
const UNVERSIONED_CACHE_CONTROL = "private, max-age=3600";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ shortcode: string }> }
) {
  const { shortcode } = await params;

  try {
    const post = await getPostByShortcode(shortcode);
    const thumbnail = post?.thumbnail;
    if (!thumbnail) {
      return NextResponse.json({ error: "No thumbnail for this post." }, { status: 404 });
    }

    if (thumbnail.startsWith("data:")) {
      const parsed = parseImageDataUri(thumbnail);
      if (!parsed) {
        return NextResponse.json({ error: "Unsupported thumbnail type." }, { status: 415 });
      }
      const bytes = Buffer.from(parsed.base64, "base64");
      return new NextResponse(bytes, {
        headers: {
          "Content-Type": parsed.mimeType,
          "Content-Disposition": 'inline; filename="thumbnail"',
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "Cache-Control": request.nextUrl.searchParams.has("v")
            ? VERSIONED_CACHE_CONTROL
            : UNVERSIONED_CACHE_CONTROL,
        },
      });
    }

    const resolved = resolveThumbnailUrl(thumbnail);
    if (!resolved) {
      return NextResponse.json({ error: "No thumbnail for this post." }, { status: 404 });
    }
    return NextResponse.redirect(new URL(resolved, request.url));
  } catch (err) {
    return errorResponse(err);
  }
}
