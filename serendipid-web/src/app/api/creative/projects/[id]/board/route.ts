import { NextRequest, NextResponse } from "next/server";
import { addPostToBoard, createBoard, fetchCreativeProject, updateCreativeProject } from "@/lib/apiClient";
import { loadLibraryNames, sourcesOfIdea } from "@/lib/postNames";
import { errorResponse } from "@/lib/routeError";

/** Makes a board with the posts the project came from, as its moodboard. */
export async function POST(_request: NextRequest, { params }: RouteContext<"/api/creative/projects/[id]/board">) {
  const { id } = await params;
  try {
    const project = await fetchCreativeProject(Number(id));
    const sources = sourcesOfIdea(project.idea, await loadLibraryNames(project.idea.lines.map((line) => line.source)));
    const board = await createBoard(project.title);
    // Linked first: if adding a post fails, the board is still found from the project.
    await updateCreativeProject(project.id, { board_id: board.id });
    for (const shortcode of sources) await addPostToBoard(board.id, shortcode);
    return NextResponse.json({ id: board.id });
  } catch (err) {
    return errorResponse(err);
  }
}
