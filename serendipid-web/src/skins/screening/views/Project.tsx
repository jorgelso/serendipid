import Link from "next/link";
import ProjectEditor from "@/components/ProjectEditor";
import ResearchPanel from "@/components/ResearchPanel";
import { creativeHref, SLOT_LABELS } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import type { ProjectViewProps } from "../../types";
import { longDate } from "./dates";
import Title from "./Title";

// Lines that come from no post.
const OWN: Record<string, string> = {
  NEW: "New. It comes from no post.",
  KNOWN: "Craft knowledge. It comes from no post.",
  HIDDEN: "From a post that is not shown.",
};

function Frame({ shortcode, names }: { shortcode: string; names: PostNames }) {
  const thumbnail = names.get(shortcode)?.thumbnail;
  return (
    <Link href={creativeHref(shortcode)} className="scr-source" tabIndex={-1} aria-hidden="true">
      {thumbnail && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="scr-glow" src={thumbnail} alt="" loading="lazy" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="scr-picture" src={thumbnail} alt="" loading="lazy" />
        </>
      )}
    </Link>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="scr-trow">
      <h3>{label}</h3>
      <div>{children}</div>
    </div>
  );
}

function Posts({ label, entries, names }: { label: string; entries: { post: string; text: string }[]; names: PostNames }) {
  const known = entries.filter((entry) => names.has(entry.post));
  if (!known.length) return null;
  return (
    <Row label={label}>
      <ul className="scr-drawn">
        {known.map((entry) => (
          <li key={entry.post}>
            <Frame shortcode={entry.post} names={names} />
            <p>
              <Link href={creativeHref(entry.post)}>{names.get(entry.post)!.text}</Link>
              <span>{entry.text}</span>
            </p>
          </li>
        ))}
      </ul>
    </Row>
  );
}

/** An idea of the owner's as a film treatment: each part of it beside the frame it comes from. */
export default function Project({ project, names, hasBoard, research }: ProjectViewProps) {
  const { idea } = project;
  return (
    <div className="scr-project">
      <header>
        <p className="scr-facts">
          <Link href="/creativity/projects">All projects</Link>
          {longDate(project.created_at) && <span>Kept on {longDate(project.created_at)}</span>}
        </p>
        <h2 className="scr-title" data-long={project.title.length > 56 || undefined}>
          <Title text={project.title} />
        </h2>
      </header>

      <div className="scr-treatment">
        {idea.title !== project.title && <p className="scr-facts">First called “{idea.title}”</p>}
        <p className="scr-logline">{idea.idea}</p>
        <Row label="Limit">
          <p className="scr-rule">{idea.limit}</p>
        </Row>
        <ol>
          {idea.lines.map((line) => (
            <li key={line.text} className="scr-trow">
              {names.has(line.source) ? <Frame shortcode={line.source} names={names} /> : <span className="scr-noframe" aria-hidden="true" />}
              <div>
                <h3>{SLOT_LABELS[line.slot] ?? line.slot}</h3>
                <p>{line.text}</p>
                <p className="scr-from">
                  {names.has(line.source) ? (
                    <>
                      From <Link href={creativeHref(line.source)}>{names.get(line.source)!.text}</Link>
                    </>
                  ) : (
                    (OWN[line.source] ?? "From a post that is no longer here.")
                  )}
                  {idea.added?.includes(line.source) && " Added to the posts you picked."}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <Row label="First hour"><p>{idea.first_hour}</p></Row>
        <Row label="Needs"><p>{idea.needs}</p></Row>
        {idea.steps && idea.steps.length > 0 && (
          <Row label="How to do it">
            <ol className="scr-steps">
              {idea.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </Row>
        )}
        {idea.steps?.length && idea.other_way ? <Row label="A simpler way"><p>{idea.other_way}</p></Row> : null}
        {idea.steps?.length && idea.risk ? <Row label="What can go wrong"><p>{idea.risk}</p></Row> : null}
        <Posts label="Saved posts that teach a step" entries={(idea.help ?? []).map((e) => ({ post: e.post, text: e.teaches }))} names={names} />
        <Posts label="Left out" entries={(idea.left_out ?? []).map((e) => ({ post: e.post, text: e.why || "Not used." }))} names={names} />
        {project.round_id !== null && (
          <p className="scr-aside">
            <Link href={`/creativity/make/${project.round_id}`}>Change it, or see the ideas next to it</Link>
          </p>
        )}
        {project.source === "manual" && (
          <p className="scr-aside">From the trial made by hand, before the app wrote ideas. You said you would start it.</p>
        )}
        {research && (
          <section data-ui="section" className="scr-after">
            <h2 data-ui="heading">Find out more</h2>
            <p className="scr-from">Looks up how to do something in this project. The idea is sent along; your notes are not.</p>
            <ResearchPanel target={{ projectId: project.id }} list={research} />
          </section>
        )}
      </div>

      <aside className="scr-desk" aria-label="Your work on it">
        <ProjectEditor project={project} hasBoard={hasBoard} />
      </aside>
    </div>
  );
}
