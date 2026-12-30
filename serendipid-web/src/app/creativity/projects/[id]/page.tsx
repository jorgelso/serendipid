import Link from "next/link";
import { notFound } from "next/navigation";
import CreativeIdeaCard from "@/components/CreativeIdeaCard";
import ProjectEditor from "@/components/ProjectEditor";
import ResearchPanel from "@/components/ResearchPanel";
import { fetchBoards, fetchCreativeProject, fetchCreativeResearch, SerendipidApiError } from "@/lib/apiClient";
import { loadLibraryNames, postsOfIdea, type PostNames } from "@/lib/postNames";
import { skinView } from "@/skins/server";
import type { CreativeProject, CreativeResearchList } from "@/types/domain";

export default async function ProjectPage(props: PageProps<"/creativity/projects/[id]">) {
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) notFound();

  let project: CreativeProject;
  let names: PostNames;
  let hasBoard: boolean;
  let research: CreativeResearchList | null;
  try {
    project = await fetchCreativeProject(id);
    const [found, boards, list] = await Promise.all([
      loadLibraryNames(postsOfIdea(project.idea)),
      fetchBoards(),
      fetchCreativeResearch({ project_id: id }),
    ]);
    names = found;
    research = list;
    // The board can be deleted on the Boards page.
    hasBoard = boards.some((board) => board.id === project.board_id);
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) notFound();
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading this project."}
      </div>
    );
  }

  // A web style may draw the project its own way (src/skins).
  const View = await skinView("Project");
  if (View) return <View project={project} names={names} hasBoard={hasBoard} research={research} />;

  return (
    <>
      <Link href="/creativity/projects" className="text-sm font-bold text-coral-ink">
        All projects
      </Link>
      <div className="mt-3 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <ProjectEditor project={project} hasBoard={hasBoard} />
        <div>
          <CreativeIdeaCard idea={project.idea} names={names}>
            {project.round_id !== null && (
              <Link href={`/creativity/make/${project.round_id}`} className="text-sm font-bold text-coral-ink">
                Change it, or see the ideas next to it
              </Link>
            )}
            {project.source === "manual" && (
              <p className="text-sm text-ink-muted">From the trial made by hand, before the app wrote ideas. You said you would start it.</p>
            )}
          </CreativeIdeaCard>
        </div>
      </div>
      {research && (
        <section data-ui="section" className="mt-12 max-w-3xl">
          <h2 data-ui="heading" className="font-display text-xl font-semibold">Find out more</h2>
          <p className="mb-3 mt-1 max-w-prose text-sm text-ink-muted">
            Looks up how to do something in this project. The idea is sent along; your notes are not.
          </p>
          <ResearchPanel target={{ projectId: id }} list={research} />
        </section>
      )}
    </>
  );
}
