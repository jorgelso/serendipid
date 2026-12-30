"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { useQualifyingView } from "@/lib/useQualifyingView";
import type { ClientPost } from "@/types/domain";
import { duration, langCode, longDate, monthName, no, sentenceList, splitTitle, type AtlasPost } from "../lib/words";
import Boards from "../parts/Boards";
import Importance from "../parts/Importance";
import Remove from "../parts/Remove";
import { useVideo } from "../player/media";
import { Frame, Seconds, SlideRule, SlideTransport, Transport } from "../player/Player";
import { shapeOf, usePlayer } from "../player/usePlayer";
import TopLine from "../TopLine";
import { Analysis, analysisOf } from "./Analysis";
import Edit, { type Edits } from "./Edit";
import Kin, { type Neighbour } from "./Kin";
import { drawLeaders } from "./leaders";
import { AddToLibrary, Reference } from "./Marks";
import { Summary } from "./prose";
import Rating from "./Rating";
import Version, { FetchVideo } from "./Version";

export interface PostSheetProps {
  post: ClientPost;
  /** The same save as the board knows it. */
  print: AtlasPost;
  total: number;
  /** The month of its plate. */
  month: string;
  newer: AtlasPost | null;
  older: AtlasPost | null;
  /** The Instagram folders it was saved in. */
  folders: string[];
  /** Its place in the Creativity section, or null when the backend cannot say. */
  creative: { inScope: boolean; analysed: boolean; reference: boolean; seconds: number | null } | null;
  kin: Neighbour[];
}

function Note({ k, label, children }: { k: string; label?: string; children: React.ReactNode }) {
  return (
    <section className={`atl-note atl-note-${k}`} data-k={k}>
      {label && <h2 className="atl-note-label">{label}</h2>}
      {children}
    </section>
  );
}

/** What it is, whose, and when, as one plain passage. */
function factsOf(post: ClientPost, slides: number, videos: number, seconds: number | null): string {
  const kind =
    post.content_type === "youtube" ? "YouTube video"
    : post.content_type === "webpage" ? "Web page"
    : slides > 1 ? `Carousel of ${slides}`
    : slides === 1 && !videos ? "Picture"
    : "Reel";
  const out = [`${kind}${seconds && slides < 2 ? `, ${duration(seconds)}` : ""}.`];
  out.push(`By @${post.username}.`);
  if (post.post_date) out.push(`Posted ${longDate(post.post_date)}.`);
  if (post.date_saved) out.push(`Saved ${longDate(post.date_saved)}.`);
  if (post.likes) out.push(`${post.likes.toLocaleString("en")} likes.`);
  return out.join(" ");
}

function languageWord(languages: string[]): string {
  const known = languages.filter((word) => word !== "other");
  if (!known.length) return "";
  if (known[0].startsWith("no dialogue")) return "No speech.";
  const names = known.filter((word) => !word.startsWith("no dialogue")).map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  return `Spoken in ${sentenceList(names)}.`;
}

/** "Name by somebody | https://...": the name leads to where it was found. */
function Music({ music }: { music: string }) {
  const [name, address = ""] = music.split(/\s\|\s/);
  const words = /[.!?)]$/.test(name) ? name : `${name}.`;
  return /^(https?:\/\/|spotify:)/.test(address) ? (
    <>
      Music:{" "}
      <a href={address} target="_blank" rel="noreferrer">
        {words}
      </a>
    </>
  ) : (
    <>{/^no\b/i.test(name) ? words : `Music: ${words}`}</>
  );
}

/** One save: the print at the centre, its notes at the ends of hairlines, its
 * neighbours below on a thread. */
export default function PostSheet({ post: given, print, total, month, newer, older, folders, creative, kin }: PostSheetProps) {
  const router = useRouter();
  // What was changed here, until the page brings the save again.
  const [changed, setChanged] = useState<{ of: ClientPost; edits: Partial<ClientPost> } | null>(null);
  const post = changed?.of === given ? { ...given, ...changed.edits } : given;
  const change = (edits: Partial<ClientPost>) => setChanged((before) => ({ of: given, edits: { ...(before?.of === given ? before.edits : {}), ...edits } }));
  const [editing, setEditing] = useState(false);

  const player = usePlayer(print, given.media_urls);
  const { onVideoTimeUpdate } = useQualifyingView(given);
  const { head, deck } = splitTitle(post.title);
  const lang = langCode(post.language);
  const { slides, frame, ratio, video } = player;
  const videos = slides.filter((slide) => slide.kind === "video").length;
  const length = useVideo(video, (now) => now.duration);
  const seconds = length || creative?.seconds || null;

  useEffect(() => {
    document.title = `Serendipid: ${head}`;
  }, [head]);

  // The leaders, drawn again whenever a note or the print changes its place.
  const stage = useRef<HTMLElement>(null);
  const leaders = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const table = stage.current;
    const svg = leaders.current;
    if (!table || !svg || !frame) return;
    let waiting = 0;
    const draw = () => {
      cancelAnimationFrame(waiting);
      waiting = requestAnimationFrame(() => drawLeaders(svg, table, frame));
    };
    const watch = new ResizeObserver(draw);
    watch.observe(frame);
    for (const el of table.querySelectorAll(".atl-notes, .atl-note")) watch.observe(el);
    document.fonts?.ready.then(draw);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(waiting);
    };
  }, [frame, ratio, editing]);

  const step = (to: AtlasPost | null, before: string, after: string, rel: string) =>
    to && (
      <Link href={`/post/${to.id}`} rel={rel} title={splitTitle(to.title).head}>
        {before}
        <b>{no(to.n)}</b>
        {after}
      </Link>
    );
  const steps = (
    <>
      {step(newer, "newer ", "", "prev")}
      {step(older, "", " older", "next")}
    </>
  );

  const missing = slides.length === 0;
  const isInstagram = given.content_type === "instagram";

  return (
    <div className="atl-own">
      <TopLine trail={[["home", "/"], [monthName(month), `/?m=${month}`], [`save ${no(print.n)} of ${total.toLocaleString("en")}`]]} steps={steps} />
      <div className="atl-sheet">
        <div className="atl-steps-line">{steps}</div>
        <section className="atl-stage" ref={stage} aria-label="The save and its notes">
          <div className="atl-notes atl-notes-l">
            <Note k="title">
              <p className="atl-note-no">
                <span className="atl-numeral">{no(print.n)}</span>
                <span className="atl-note-of">of {total.toLocaleString("en")}</span>
              </p>
              {editing ? (
                <Edit
                  post={post}
                  onCancel={() => setEditing(false)}
                  onSaved={(edits: Edits) => {
                    change(edits);
                    setEditing(false);
                  }}
                />
              ) : (
                <>
                  <h1 className="atl-post-title atl-quote" lang={lang}>
                    {head}
                  </h1>
                  {deck && (
                    <p className="atl-post-deck" lang={lang}>
                      {deck}
                    </p>
                  )}
                </>
              )}
            </Note>
            {(post.summary || analysisOf(post).length > 0) && !editing && (
              <Note k="summary" label="what a model wrote about it">
                {post.summary && <Summary text={post.summary} className="atl-post-summary" />}
                <Analysis post={post} />
              </Note>
            )}
            <Note k="facts" label={slides.length > 1 ? "its slides and dates" : "its length and dates"}>
              <p className="atl-post-facts">
                {factsOf(post, slides.length, videos, seconds)} {languageWord(post.language)} {missing && isInstagram && "The video itself is not stored, only this picture. "}
                {folders.length > 0 && `Kept in the Instagram ${folders.length > 1 ? "folders" : "folder"} ${sentenceList(folders.map((name) => `“${name}”`))}. `}
                {post.music && <Music music={post.music} />}
              </p>
            </Note>
          </div>

          <figure className={`atl-specimen ${shapeOf(ratio)}`} style={{ "--ar": ratio } as React.CSSProperties}>
            <div className="atl-player">
              <Frame player={player} title={head} onTime={onVideoTimeUpdate} />
              {slides.length > 1 && (
                <>
                  <SlideTransport player={player} />
                  <SlideRule player={player} />
                </>
              )}
              {slides[player.index]?.kind === "video" && (
                <>
                  <Transport player={player} />
                  <Seconds player={player} />
                </>
              )}
              {missing && isInstagram && <FetchVideo url={given.url} />}
              {missing && !isInstagram && (
                <div className="atl-transport">
                  <a className="atl-t-play" href={given.url} target="_blank" rel="noreferrer">
                    open the original
                  </a>
                  <span className="atl-t-time">no copy is kept here</span>
                </div>
              )}
            </div>
          </figure>

          <div className="atl-notes atl-notes-r">
            {post.category.length > 0 && (
              <Note k="cats" label="filed under">
                <ul className="atl-post-cats">
                  {[...new Set(post.category)].map((category) => (
                    <li key={category}>
                      <Link href={`/browse?category=${encodeURIComponent(category)}`}>{category}</Link>
                    </li>
                  ))}
                </ul>
              </Note>
            )}
            {post.tags.length > 0 && (
              <Note k="tags" label="tags">
                <p className="atl-post-tags">
                  {[...new Set(post.tags)].map((tag) => (
                    <Fragment key={tag}>
                      {/* Not loaded ahead: a search asks a model. */}
                      <Link href={`/search?q=${encodeURIComponent(tag)}`} prefetch={false}>
                        {tag.replace(/^#/, "")}
                      </Link>{" "}
                    </Fragment>
                  ))}
                </p>
              </Note>
            )}
            <Note k="imp" label="importance">
              <Importance shortcode={given.shortcode} importance={post.importance} source={post.importance_source} ai={post.ai_importance} onSaved={change} />
            </Note>
            <Note k="rate" label="your rating">
              <Rating post={post} onSaved={change} />
            </Note>
            {post.caption && (
              <Note k="caption" label="the maker's caption">
                <p className="atl-post-caption atl-quote" lang={lang}>
                  {post.caption.trim()}
                </p>
              </Note>
            )}
            <Note k="keep" label="keep">
              <Boards shortcode={given.shortcode}>
                {creative?.inScope && (
                  <Link className="atl-word-btn" href={`/creativity/${encodeURIComponent(given.shortcode)}`}>
                    {creative.analysed ? "open its record" : "in the library, not analysed yet"}
                  </Link>
                )}
                {creative && <Reference shortcode={given.shortcode} initial={creative.reference} />}
                {creative && !creative.inScope && <AddToLibrary shortcode={given.shortcode} />}
                <button type="button" className="atl-word-btn" onClick={() => setEditing(true)} disabled={editing}>
                  edit
                </button>
                <a className="atl-word-btn" href={given.url} target="_blank" rel="noreferrer">
                  see the original
                </a>
                <Remove
                  shortcode={given.shortcode}
                  onGone={() => {
                    router.push(older ? `/post/${older.id}` : "/");
                    router.refresh();
                  }}
                />
              </Boards>
            </Note>
            {given.needs_review && (
              <Note k="version" label="an older analysis">
                <Version shortcode={given.shortcode} version={given.analysis_version} />
              </Note>
            )}
          </div>
          <svg ref={leaders} className="atl-leaders" aria-hidden />
        </section>
        <Kin list={kin} frame={frame} />
      </div>
    </div>
  );
}
