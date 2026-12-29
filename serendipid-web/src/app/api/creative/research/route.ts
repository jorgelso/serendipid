import { NextRequest, NextResponse } from "next/server";
import { fetchCreativeResearch, startCreativeResearch, type ResearchTarget } from "@/lib/apiClient";
import { errorResponse } from "@/lib/routeError";

/** Whether something is still being found out for a post or a project. */
export async function GET(request: NextRequest) {
  const shortcode = request.nextUrl.searchParams.get("shortcode");
  const projectId = Number(request.nextUrl.searchParams.get("projectId"));
  if (!shortcode && !projectId) {
    return NextResponse.json({ error: "Name a post or a project." }, { status: 400 });
  }
  try {
    const list = await fetchCreativeResearch(shortcode ? { shortcode } : { project_id: projectId });
    return NextResponse.json({ working: list?.research.some((entry) => entry.state === "working") ?? false });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Starts a web search for a post or a project. It costs money, within the monthly limit. */
export async function POST(request: NextRequest) {
  const { shortcode, projectId, question = "" } = (await request.json().catch(() => null)) ?? {};
  const target: ResearchTarget | null =
    typeof shortcode === "string" ? { shortcode } : Number.isInteger(projectId) ? { project_id: projectId } : null;
  if (!target || typeof question !== "string") {
    return NextResponse.json({ error: "Name a post or a project." }, { status: 400 });
  }
  try {
    return NextResponse.json(await startCreativeResearch(target, question));
  } catch (err) {
    return errorResponse(err);
  }
}
