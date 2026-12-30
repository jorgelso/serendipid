"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import ResearchPanel from "@/components/ResearchPanel";
import { creativeHref, SLOT_LABELS } from "@/lib/creativeLabels";
import type { CreativeProject, CreativeResearchList } from "@/types/domain";
import { bands, type Ref } from "../library/refs";
import { longDate, no, sentenceList } from "../lib/words";
import TopLine from "../TopLine";
import Own, { STATES } from "./Own";
import { layPanel, drawThreads } from "./panel";

export interface OtherProject {
  id: number;
  title: string;
  /** How many lines it has. */
  lines: number;
  sources: string[];
}

const two = (n: number) => String(n).padStart(2, "0");
const slotWord = (slot: string) => (SLOT_LABELS[slot] ?? slot).toLowerCase();
const SLOT_SAY: Record<string, string> = { why: "the reason for it", form: "its shape", matter: "what it is made of", sound: "what is heard", how: "how it is made" };
/** Lines that come from no post. */
const OWN: Record<string, [string, string]> = { NEW: ["new", "no source"], KNOWN: ["craft", "known by makers"], HIDDEN: ["hidden", "not shown"] };
const counted = (n: number, one: string, many: string) => (n === 1 ? `one ${one}` : `${n} ${many}`);

function Head({ name, say }: { name: string; say?: string | number }) {
  return (
    <h2 className="atl-st-head">
      <span className="atl-st-name">{name}</span>
      {say !== undefined && <span className="atl-st-count">{say}</span>}
    </h2>
  );
}

function Plain({ name, say, text }: { name: string; say: string; text: string }) {
  return (
    text && (
      <section className="atl-st-sec">
        <Head name={name} say={say} />
        <p className="atl-proj-plain">{text}</p>
      </section>
    )
  );
}

/** The post a line comes from, or that there is none. */
function Source({ post, kind }: { post: Ref | undefined; kind?: string }) {
  if (post)
    return (
      <Link className="atl-pl-src" href={creativeHref(post.id)} title={post.title} aria-label={`From ${post.title}, by ${post.user}`}>
        <span className="atl-pl-pic">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {post.thumb && <img src={post.thumb} alt="" width={post.w} height={post.h} />}
        </span>
        <span className="atl-pl-t" lang={post.lang}>
          {post.title}
        </span>
        <span className="atl-pl-by">{post.user}</span>
      </Link>
    );
  const [word, say] = OWN[kind ?? ""] ?? ["post", "no longer saved"];
  return (
    <span className="atl-pl-src is-new">
      <i className="atl-pl-new" aria-hidden />
      <span className="atl-pl-no">{word}</span>
      <span className="atl-pl-by">{say}</span>
    </span>
  );
}

export default function ProjectSheet({
  project,
  sources,
  near,
  projects,
  refs,
  hasBoard,
  research,
}: {
  project: CreativeProject;
  /** The posts its lines come from, in the order the lines call on them. */
  sources: string[];
  near: string[];
  projects: OtherProject[];
  refs: Map<string, Ref>;
  hasBoard: boolean;
  research: CreativeResearchList | null;
}) {
  const { idea } = project;
  // What the pointer is on: a source, or a line and the source it comes from.
  const [at, setAt] = useState<{ line?: number; post?: string }>({});
  const pinned = sources.map((id) => refs.get(id)!);
  const feeds = new Map(sources.map((id) => [id, idea.lines.flatMap((line, i) => (line.source === id ? [i] : []))]));
  const fed = [...feeds.values()].reduce((sum, list) => sum + list.length, 0);

  const panel = useRef<HTMLDivElement>(null);
  const ledger = useRef<HTMLElement>(null);
  const threads = useRef<SVGSVGElement>(null);
  const draw = useRef(() => {});
  useEffect(() => {
    draw.current = () => drawThreads(threads.current!, panel.current!, ledger.current!, at);
    draw.current();
  });
  useEffect(() => {
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => draw.current());
    };
    const lay = () => {
      layPanel(panel.current!);
      redraw();
    };
    // The board follows the window; the lines move when the ledger grows.
    const watch = new ResizeObserver(lay);
    watch.observe(panel.current!);
    watch.observe(ledger.current!);
    window.addEventListener("scroll", redraw, { passive: true });
    window.addEventListener("resize", lay);
    document.fonts?.ready.then(lay);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      window.removeEventListener("scroll", redraw);
      window.removeEventListener("resize", lay);
    };
  }, []);
  const leave = (event: React.FocusEvent) => !event.currentTarget.contains(event.relatedTarget) && setAt({});

  const k = projects.findIndex((other) => other.id === project.id);
  const step = (to: OtherProject | undefined, before: string, after: string, rel: string) =>
    to && (
      <Link href={`/creativity/projects/${to.id}`} rel={rel} title={to.title}>
        {before}
        <b>{two(to.id)}</b>
        {after}
      </Link>
    );
  const steps = (
    <>
      {step(projects[k - 1], "before ", "", "prev")}
      {step(projects[k + 1], "", " after", "next")}
    </>
  );
  const help = (idea.help ?? []).filter((entry) => refs.has(entry.post));
  const leftOut = (idea.left_out ?? []).filter((entry) => refs.has(entry.post));

  return (
    <div className="atl-own">
      <TopLine trail={[["creativity", "/creativity"], ["projects", "/creativity/projects"], [`project ${k + 1} of ${projects.length}`]]} steps={steps} />
      <div className="atl-proj">
        <div className="atl-steps-line">{steps}</div>
        <section className="atl-proj-board" aria-label="The panel made for this project">
          <div className="atl-proj-name">
            <span className="atl-card atl-card-big atl-numeral" aria-hidden>
              {project.id}
            </span>
            <div className="atl-proj-name-text">
              <h1 className="atl-proj-title">{project.title}</h1>
              <p className="atl-proj-sub">
                {pinned.length ? `${counted(pinned.length, "source", "sources")} pinned, ${fed} of ${idea.lines.length} lines on a thread` : "nothing pinned yet"}
              </p>
            </div>
          </div>
          <div className="atl-proj-panel" ref={panel} onMouseLeave={() => setAt({})} onBlur={leave}>
            {pinned.map((post) => {
              const slots = [...new Set(feeds.get(post.id)!.map((i) => slotWord(idea.lines[i].slot)))];
              return (
                <Link
                  key={post.id}
                  className={at.post === post.id ? "atl-pp is-pointed" : "atl-pp"}
                  href={creativeHref(post.id)}
                  data-id={post.id}
                  data-ar={post.w / post.h}
                  aria-label={`${post.title}, by ${post.user}. ${post.line} It feeds ${sentenceList(slots)}.`}
                  onMouseEnter={() => setAt({ post: post.id })}
                  onFocus={() => setAt({ post: post.id })}
                >
                  <span className="atl-pp-pic">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {post.thumb && <img src={post.thumb} alt="" width={post.w} height={post.h} className={post.rounded ? "is-rounded" : undefined} />}
                  </span>
                  <span className="atl-pp-pal" style={{ background: bands(post.palette) }} />
                  <span className="atl-pp-cap" aria-hidden>
                    <span className="atl-pp-no atl-numeral">{no(post.n)}</span>
                    <span className="atl-pp-t" lang={post.lang}>
                      {post.title}
                    </span>
                    <span className="atl-pp-by">{post.user}</span>
                    <span className="atl-pp-feeds">feeds {slots.join(", ")}</span>
                  </span>
                </Link>
              );
            })}
            {!pinned.length && <p className="atl-proj-empty">No picture is pinned to this project. None of its lines comes from a post you have saved now.</p>}
          </div>
          {near.length > 0 && (
            <div className="atl-proj-near">
              <p className="atl-near-name">
                <span>near the sources</span>
                <span className="atl-near-say">in the library, not pinned</span>
              </p>
              <div className="atl-near-strip">
                {near.map((id) => {
                  const post = refs.get(id)!;
                  return (
                    <Link key={id} className="atl-near-print" href={creativeHref(id)} title={post.title} aria-label={`${post.title}, by ${post.user}. ${post.line}`} style={{ aspectRatio: (post.w / post.h).toFixed(3) }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {post.thumb && <img src={post.thumb} alt="" loading="lazy" width={post.w} height={post.h} />}
                      <span className="atl-near-no" aria-hidden>
                        {no(post.n)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="atl-proj-ledger atl-paper" ref={ledger} aria-label="The project, line by line">
          <header className="atl-rec-head">
            <p className="atl-rec-kind">
              project {two(project.id)} · {project.status === "idea" ? "an idea, not started" : STATES[project.status]} · written {longDate(project.created_at)}
            </p>
            <p className="atl-rec-line">{idea.idea}</p>
            {project.source === "manual" && <p className="atl-proj-from">From the trial made by hand, before the app wrote ideas. You said you would start it.</p>}
          </header>

          <section className="atl-st-sec" onMouseLeave={() => setAt({})} onBlur={leave}>
            <Head name="the lines" say={`${idea.lines.length}, each from a source or new`} />
            {idea.lines.map((line, i) => {
              const post = refs.get(line.source);
              const over = () => setAt({ line: i, post: post?.id });
              const pointed = at.line === undefined ? at.post !== undefined && at.post === post?.id : at.line === i;
              return (
                <div key={line.text} className={`atl-st atl-pl${post ? "" : " is-new"}${pointed ? " is-pointed" : ""}`} data-line={i} data-id={post?.id} onMouseEnter={over} onFocus={over}>
                  <span className="atl-st-no">{two(i + 1)}</span>
                  <div className="atl-st-body">
                    <span className="atl-st-kind">
                      {slotWord(line.slot)}
                      {SLOT_SAY[line.slot] && `: ${SLOT_SAY[line.slot]}`}
                    </span>
                    <p className="atl-st-text">{line.text}</p>
                    {idea.added?.includes(line.source) && <p className="atl-st-plain">Added to the posts you picked.</p>}
                  </div>
                  <Source post={post} kind={line.source} />
                </div>
              );
            })}
          </section>

          <Plain name="the rule" say="one limit to work inside" text={idea.limit} />
          <Plain name="the first hour" say="where to begin" text={idea.first_hour} />
          <Plain name="what it needs" say="tools, things, time" text={idea.needs} />

          {(idea.steps?.length || idea.other_way || idea.risk) && (
            <section className="atl-st-sec">
              <Head name="how to do it" say={idea.steps?.length ? counted(idea.steps.length, "step", "steps") : undefined} />
              {idea.steps?.map((text, i) => (
                <div key={text} className="atl-st atl-proj-step">
                  <span className="atl-st-no">{two(i + 1)}</span>
                  <p className="atl-st-text">{text}</p>
                </div>
              ))}
              {[
                ["a simpler way", idea.other_way],
                ["what can go wrong", idea.risk],
              ].map(
                ([name, text]) =>
                  text && (
                    <div key={name} className="atl-st atl-proj-step">
                      <span />
                      <div className="atl-st-body">
                        <span className="atl-st-kind">{name}</span>
                        <p className="atl-st-text">{text}</p>
                      </div>
                    </div>
                  )
              )}
            </section>
          )}
          {help.length > 0 && (
            <section className="atl-st-sec">
              <Head name="to learn it from" say="saved posts that teach a step" />
              {help.map((entry) => (
                <div key={entry.post} className="atl-st atl-pl atl-proj-step">
                  <span />
                  <p className="atl-st-text">{entry.teaches}</p>
                  <Source post={refs.get(entry.post)} />
                </div>
              ))}
            </section>
          )}
          {leftOut.length > 0 && (
            <section className="atl-st-sec">
              <Head name="left out" say="picked, and not used" />
              {leftOut.map((entry) => (
                <div key={entry.post} className="atl-st atl-pl is-new">
                  <span />
                  <p className="atl-st-text">{entry.why || "Not used."}</p>
                  <Source post={refs.get(entry.post)} />
                </div>
              ))}
            </section>
          )}

          <Own project={project} hasBoard={hasBoard} />

          {research && (
            <section className="atl-st-sec">
              <Head name="find out more" say="how to do something in it" />
              <div className="atl-proj-field atl-proj-research">
                <p className="atl-proj-say">Looks up how to do something in this project. The idea is sent along; your notes are not.</p>
                <ResearchPanel target={{ projectId: project.id }} list={research} />
              </div>
            </section>
          )}

          <section className="atl-st-sec atl-rec-others">
            <Head name="all the projects" say={projects.length} />
            {projects.map((other) => (
              <Link key={other.id} className="atl-row atl-proj-row" href={`/creativity/projects/${other.id}`} aria-current={other.id === project.id ? "page" : undefined}>
                <span className="atl-r-no">{two(other.id)}</span>
                <span className="atl-proj-row-t">
                  <span className="atl-r-head">{other.title}</span>
                  <span className="atl-r-maker">
                    {counted(other.lines, "line", "lines")}, {other.sources.length ? counted(other.sources.length, "source", "sources") : "no source"}
                  </span>
                </span>
                <span className="atl-proj-row-pics" aria-hidden>
                  {other.sources.slice(0, 3).map((id) => {
                    const thumb = refs.get(id)?.thumb;
                    // eslint-disable-next-line @next/next/no-img-element
                    return thumb && <img key={id} src={thumb} alt="" loading="lazy" />;
                  })}
                </span>
              </Link>
            ))}
          </section>
        </section>
      </div>
      <svg ref={threads} className="atl-threads atl-proj-threads" aria-hidden />
    </div>
  );
}
