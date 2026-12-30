import Link from "next/link";
import { fetchCreativeProjects, SerendipidApiError } from "@/lib/apiClient";
import { PROJECT_STATUS_LABELS } from "@/lib/creativeLabels";
import { loadLibraryNames, sourcesOfIdea, type PostNames } from "@/lib/postNames";
import type { CreativeProject, CreativeProjectStatus } from "@/types/domain";

// Projects change on other pages.
export const dynamic = "force-dynamic";

function ProjectCard({ project, names }: { project: CreativeProject; names: PostNames }) {
  return (
    <Link data-ui="tile"
      href={`/creativity/projects/${project.id}`}
      className="group flex flex-col rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-ink"
    >
      <span className="flex gap-1.5">
        {sourcesOfIdea(project.idea, names)
          .slice(0, 5)
          .map((shortcode) => (
            <span data-ui="thumb" key={shortcode} className="block h-14 w-11 overflow-hidden rounded-lg bg-surface-2">
              {names.get(shortcode)?.thumbnail && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={names.get(shortcode)!.thumbnail!} alt="" loading="lazy" className="h-full w-full object-cover" />
              )}
            </span>
          ))}
      </span>
      <span className="mt-3 font-display text-lg font-semibold leading-snug group-hover:text-coral-ink">{project.title}</span>
      <span className="mt-1 line-clamp-3 text-sm leading-relaxed text-ink-muted">{project.idea.idea}</span>
      {project.source === "manual" && <span className="mt-3 text-xs text-ink-muted">From the trial made by hand</span>}
    </Link>
  );
}

export default async function ProjectsPage() {
  let projects: CreativeProject[];
  let names: PostNames;
  try {
    projects = await fetchCreativeProjects();
    names = await loadLibraryNames(projects.flatMap((project) => project.idea.lines.map((line) => line.source)));
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading your projects."}
      </div>
    );
  }

  if (!projects.length) {
    return (
      <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">
        No projects yet. Save an idea you want to start on the{" "}
        <Link href="/creativity/make" className="font-bold text-coral-ink">
          Make
        </Link>{" "}
        page.
      </p>
    );
  }
  return (Object.keys(PROJECT_STATUS_LABELS) as CreativeProjectStatus[]).map((status) => {
    const group = projects.filter((project) => project.status === status);
    if (!group.length) return null;
    return (
      <section data-ui="section" key={status} className="mb-10">
        <h2 data-ui="heading" className="mb-3 font-display text-xl font-semibold">
          {PROJECT_STATUS_LABELS[status]} <span data-ui="chip" data-kind="count" className="text-ink-muted">{group.length}</span>
        </h2>
        <div data-ui="grid" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {group.map((project) => (
            <ProjectCard key={project.id} project={project} names={names} />
          ))}
        </div>
      </section>
    );
  });
}
