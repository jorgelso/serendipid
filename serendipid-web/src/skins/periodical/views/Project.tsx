import Link from "next/link";
import ProjectEditor from "@/components/ProjectEditor";
import ResearchPanel from "@/components/ResearchPanel";
import { creativeHref, PROJECT_STATUS_LABELS, SLOT_LABELS } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import type { ProjectViewProps } from "../../types";
import { fit } from "../title";

// Lines that come from no post, as CreativeIdeaCard names them.
const OWN: Record<string, string> = { NEW: "New", KNOWN: "Craft", HIDDEN: "Hidden" };

function Source({ shortcode, names }: { shortcode: string; names: PostNames }) {
  const name = names.get(shortcode);
  if (!name) return <p className="per-src per-src-own">{OWN[shortcode] ?? "Post"}</p>;
  return (
    <Link href={creativeHref(shortcode)} className="per-src">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {name.thumbnail && <img className="per-plate" src={name.thumbnail} alt="" loading="lazy" />}
      <span>{name.text}</span>
    </Link>
  );
}

function PostList({ title, entries, names }: { title: string; entries: { post: string; text: string }[]; names: PostNames }) {
  const known = entries.filter((entry) => names.has(entry.post));
  if (!known.length) return null;
  return (
    <section className="per-proj-part">
      <h3>{title}</h3>
      <ul className="per-proj-posts">
        {known.map((entry) => (
          <li key={entry.post}>
            <Source shortcode={entry.post} names={names} />
            <p>{entry.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="per-proj-part">
      <h3>{title}</h3>
      <p>{children}</p>
    </section>
  );
}

/** A project as an essay: its idea and its limit first, then every line with
 * the post it came from in the margin. The owner's own column is beside it. */
export default function Project({ project, names, hasBoard, research }: ProjectViewProps) {
  const { idea } = project;
  const pictures = [...new Set(idea.lines.map((line) => line.source))].filter((source) => names.get(source)?.thumbnail);
  return (
    <article className="per-proj">
      <header className="per-proj-head">
        <p className="per-kicker">
          <Link href="/creativity/projects">All projects</Link>
          <span>{project.status === "idea" ? "Idea" : PROJECT_STATUS_LABELS[project.status]}</span>
        </p>
        <h2 className="per-display" style={fit(project.title, 0.2)}>
          {project.title}
        </h2>
      </header>

      <div className="per-proj-open">
        <div>
          <p className="per-proj-idea">{idea.idea}</p>
          <p className="per-proj-limit">
            <b>Limit</b>
            <em>{idea.limit}</em>
          </p>
        </div>
        {pictures.length > 0 && (
          <ul className="per-proj-pictures" data-count={Math.min(pictures.length, 4)}>
            {pictures.slice(0, 4).map((shortcode) => (
              <li key={shortcode}>
                <Link href={creativeHref(shortcode)} aria-label={names.get(shortcode)!.text}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={names.get(shortcode)!.thumbnail!} alt="" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="per-proj-body">
        <div>
          <ol className="per-proj-lines">
            {idea.lines.map((line) => (
              <li key={line.text}>
                <p>
                  <b>{SLOT_LABELS[line.slot] ?? line.slot}.</b> {line.text}
                  {idea.added?.includes(line.source) && <small>Added to the posts you picked</small>}
                </p>
                <Source shortcode={line.source} names={names} />
              </li>
            ))}
          </ol>
          <Part title="First hour">{idea.first_hour}</Part>
          <Part title="Needs">{idea.needs}</Part>
          {idea.steps && idea.steps.length > 0 && (
            <section className="per-proj-part">
              <h3>How to do it</h3>
              <ol className="per-proj-steps">
                {idea.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </section>
          )}
          {idea.other_way && <Part title="A simpler way">{idea.other_way}</Part>}
          {idea.risk && <Part title="What can go wrong">{idea.risk}</Part>}
          <PostList title="Saved posts that teach a step" entries={(idea.help ?? []).map((e) => ({ post: e.post, text: e.teaches }))} names={names} />
          <PostList title="Left out" entries={(idea.left_out ?? []).map((e) => ({ post: e.post, text: e.why || "Not used." }))} names={names} />
          {project.round_id !== null && (
            <p className="per-proj-more">
              <Link href={`/creativity/make/${project.round_id}`}>Change it, or see the ideas next to it</Link>
            </p>
          )}
          {project.source === "manual" && (
            <p className="per-proj-more">From the trial made by hand, before the app wrote ideas. You said you would start it.</p>
          )}
        </div>
        <aside className="per-proj-own" aria-label="Your side of the project">
          <ProjectEditor project={project} hasBoard={hasBoard} />
        </aside>
      </div>

      {research && (
        <section className="per-proj-research">
          <header>
            <h2>Find out more</h2>
            <p>Looks up how to do something in this project. The idea is sent along; your notes are not.</p>
          </header>
          <ResearchPanel target={{ projectId: project.id }} list={research} />
        </section>
      )}
    </article>
  );
}
