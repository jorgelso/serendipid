import { fetchCreativeProjects } from "@/lib/apiClient";
import { loadLibrary } from "@/lib/creative";
import { postsOfIdea } from "@/lib/postNames";
import type { CreativeIdea, Post } from "@/types/domain";
import type { ProjectViewProps } from "../../types";
import { toRefs } from "../library/loadRefs";
import { lookScore } from "../library/refs";
import { seeded } from "../lib/words";
import { loadArchive } from "../server/archive";
import ProjectSheet from "./ProjectSheet";

/** Prints at hand under the panel. */
const NEAR = 14;

function sharedSubjects(a: Post, b: Post): number {
  const tags = new Set(b.tags.map((tag) => tag.toLowerCase()));
  return a.tags.filter((tag) => tags.has(tag.toLowerCase())).length * 2 + a.category.filter((name) => b.category.includes(name)).length + (a.username === b.username ? 3 : 0);
}

/** One project as a panel pinned for it: its sources are prints on the board,
 * its lines are rows of the ledger, and a thread runs from each source to every
 * line it feeds. */
export default async function Project({ project, hasBoard, research }: ProjectViewProps) {
  const [all, library, archive] = await Promise.all([fetchCreativeProjects(), loadLibrary({}), loadArchive()]);
  const sourcesOf = (idea: CreativeIdea) => [...new Set(idea.lines.map((line) => line.source))].filter((id) => archive.byId.has(id));

  const sources = sourcesOf(project.idea);
  const cards = new Map(library.cards.map((card) => [card.shortcode, card]));
  const near = sources.length
    ? library.cards
        .filter((card) => !sources.includes(card.shortcode))
        .map((card) => {
          const post = archive.byId.get(card.shortcode)!;
          let score = seeded(card.shortcode + project.id) * 0.4;
          for (const id of sources) {
            const source = cards.get(id);
            score += (source ? lookScore(source, card) : 0) + sharedSubjects(archive.byId.get(id)!, post) * 0.5;
          }
          return { id: card.shortcode, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, NEAR)
        .map(({ id }) => id)
    : [];

  const projects = all
    .sort((a, b) => a.id - b.id)
    .map(({ id, title, idea }) => ({ id, title, lines: idea.lines.length, sources: sourcesOf(idea) }));
  const shown = [...new Set([...sources, ...postsOfIdea(project.idea), ...near, ...projects.flatMap((other) => other.sources.slice(0, 3))])];

  return (
    <ProjectSheet
      key={project.id}
      project={project}
      sources={sources}
      near={near}
      projects={projects}
      refs={new Map((await toRefs(shown, [...library.cards, ...library.pending], archive)).map((ref) => [ref.id, ref]))}
      hasBoard={hasBoard}
      research={research}
    />
  );
}
