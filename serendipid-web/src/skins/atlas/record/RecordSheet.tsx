"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaJump } from "@/components/MediaViewer";
import { craftLabel, ROLE_LABELS, usd } from "@/lib/creativeLabels";
import { useCreativeAction, useRefreshWhile } from "@/lib/useCreativeAction";
import { useQualifyingView } from "@/lib/useQualifyingView";
import type { ClientPost, CreativeBasis, CreativePost } from "@/types/domain";
import { duration as clock, langCode, longDate, no, splitTitle, type AtlasPost } from "../lib/words";
import { usePhone } from "../lib/sheet";
import { useVideo } from "../player/media";
import { Frame, Seconds, SlideRule, SlideTransport, Transport } from "../player/Player";
import { shapeOf, usePlayer } from "../player/usePlayer";
import { Choose, Failed, Reference } from "../post/Marks";
import { Summary } from "../post/prose";
import TopLine from "../TopLine";
import Flags from "./Flags";
import StatementRow, { two, words } from "./StatementRow";
import { BASES, BASIS_WORDS, countsOf, readRecord, wrongKey, type Statement } from "./statements";

export interface RecordSheetProps {
  post: ClientPost;
  /** The same save as the board knows it. */
  print: AtlasPost;
  creative: CreativePost;
  initialJump?: MediaJump;
  /** What one analysis costs. */
  lookUsd: number;
  /** The titles of the posts that teach its techniques. */
  titles: Record<string, string>;
  /** Its place among the records, from 1, or 0 without a record. */
  place: number;
  total: number;
  before: AtlasPost | null;
  after: AtlasPost | null;
  /** The records around it, itself included. */
  around: AtlasPost[];
  /** "Find out more", when the backend can search the web. */
  research: React.ReactNode;
}

/** How far a moment may be from the playhead and still count as now, in seconds. */
const NOW = 1.3;

function ChipList({ label, colours }: { label: string; colours: { hex: string; share: number }[] }) {
  return (
    <>
      <h2 className="atl-note-label">{label}</h2>
      <ul className="atl-chips">
        {colours.map(({ hex, share }) => (
          <li key={hex} title={`${Math.round(share * 100)}% of it`}>
            <span className="atl-chip" style={{ background: hex }} />
            <span className="atl-chip-hex">{hex.toLowerCase()}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Words({ label, list }: { label: string; list: string[] }) {
  if (!list.length) return null;
  return (
    <>
      <h2 className="atl-note-label">{label}</h2>
      <p className="atl-rec-words">{list.join(", ")}</p>
    </>
  );
}

/** One reference and all that was found in it: the print stays where it is,
 * the statements are a numbered list in the ledger, and each one with a moment
 * is a numbered flag under the print. */
export default function RecordSheet({ post, print, creative, initialJump, lookUsd, titles, place, total, before, after, around, research }: RecordSheetProps) {
  const { record, measured, job } = creative;
  const player = usePlayer(print, post.media_urls, initialJump, measured?.kind === "video");
  const { slides, index: slide, video, ratio, seek, go } = player;
  const { onVideoTimeUpdate } = useQualifyingView(post);
  const { run, busy, error } = useCreativeAction();
  const running = job !== null && job !== "failed";
  useRefreshWhile(running);
  const phone = usePhone();

  const onVideo = slides[slide]?.kind === "video";
  const isVideo = measured ? measured.kind === "video" : slides.length < 2 && slides[0]?.kind !== "picture";
  const places = isVideo ? "seconds" : slides.length > 1 ? "slides" : "none";
  const { head, deck } = splitTitle(post.title);
  const lang = langCode(post.language);
  useEffect(() => {
    document.title = `Serendipid: record of ${head}`;
  }, [head]);

  const sections = useMemo(() => readRecord(creative, places, titles), [creative, places, titles]);
  const statements = useMemo(() => sections.flatMap((section) => section.list), [sections]);

  // ---- what the owner says is wrong ----------------------------------------------------------
  const [wrong, setWrong] = useState(() => new Set(creative.wrong.map(wrongKey)));
  const [failed, setFailed] = useState<string | null>(null);
  async function toggleWrong(s: Statement) {
    const key = wrongKey(s);
    const next = !wrong.has(key);
    const put = (on: boolean) =>
      setWrong((all) => {
        const changed = new Set(all);
        if (on) changed.add(key);
        else changed.delete(key);
        return changed;
      });
    put(next);
    setFailed(null);
    const res = await fetch(`/api/creative/posts/${encodeURIComponent(post.shortcode)}/wrong`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: s.kind, text: s.text, wrong: next }),
    }).catch(() => null);
    if (res?.ok) return;
    put(!next);
    setFailed(key);
  }

  // ---- pointing, choosing, and what the playhead stands on -----------------------------------------
  const [pointed, point] = useState<number | null>(null);
  const [selected, select] = useState<number | null>(null);
  const [basis, setBasis] = useState<CreativeBasis | null>(null);
  const ledger = useRef<HTMLElement>(null);
  const moments = useMemo(() => [...new Set(statements.flatMap((s) => s.at))], [statements]);
  const heard = useVideo(video, ({ time }) => moments.filter((at) => Math.abs(at - time) <= NOW).join(" "));
  const now = !isVideo ? String(slide + 1) : onVideo ? heard : "";
  const near = useMemo(() => now.split(" ").filter(Boolean), [now]);

  const jump = (at: number) => (isVideo ? seek(at) : go(at - 1));
  /** From a flag: also brings the statement into view. */
  function choose(n: number, at: number) {
    select(n);
    jump(at);
    const el = ledger.current?.querySelector(`.atl-st[data-n="${n}"]`);
    if (!el) return;
    const top = phone ? (player.frame?.closest(".atl-specimen")?.getBoundingClientRect().bottom ?? 80) : 80;
    const box = el.getBoundingClientRect();
    if (box.top < top || box.bottom > window.innerHeight - 40) el.scrollIntoView({ block: phone ? "start" : "center" });
  }
  function pressLedger(event: React.MouseEvent) {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>(".atl-st[data-n]");
    if (!row) return;
    const n = Number(row.dataset.n);
    const button = target.closest<HTMLElement>("button, a");
    if (!button) select(selected === n ? null : n);
    else if (button.dataset.at) {
      select(n);
      jump(Number(button.dataset.at));
    } else if (button.dataset.wrong) void toggleWrong(statements[n - 1]);
  }
  const pointAt = useCallback((event: React.SyntheticEvent) => {
    const row = (event.target as Element).closest<HTMLElement>(".atl-st[data-n]");
    point(row ? Number(row.dataset.n) : null);
  }, []);

  // ---- the ruler and what hangs from it ----------------------------------------------------------------
  const known = useVideo(video, (it) => it.duration);
  const duration = known || measured?.duration_s || 0;
  const hanging = useMemo(() => (sections.find((section) => section.id === "claims")?.list ?? []).filter((s) => !wrong.has(wrongKey(s))), [sections, wrong]);
  const lit = useMemo(() => (basis ? new Set(statements.filter((s) => s.basis === basis).map((s) => s.n)) : null), [basis, statements]);
  const cited = pointed !== null ? statements[pointed - 1] : undefined;
  const chosen = selected !== null ? statements[selected - 1] : undefined;
  const marks = useMemo(
    () =>
      isVideo && duration
        ? statements.flatMap((s) =>
            s.at.map((at, i) => <i key={`${s.n}:${i}`} className={words("atl-mark", s.n === pointed && "is-pointed", s.n === selected && "is-selected")} style={{ left: `${Math.min(100, (at / duration) * 100)}%` }} />)
          )
        : null,
    [isVideo, duration, statements, pointed, selected]
  );
  const score = (
    <>
      {slides.length > 1 && (
        <>
          <SlideTransport player={player} />
          <SlideRule player={player} mark={(n) => (isVideo ? "" : words(cited?.at.includes(n) && "is-cited", chosen?.at.includes(n) && "is-chosen"))} />
        </>
      )}
      {onVideo && (
        <>
          <Transport player={player} />
          <Seconds player={player}>{marks}</Seconds>
        </>
      )}
      {/* The moments of a video hang from its ruler, so they are away while another slide is in view. */}
      <Flags player={player} list={isVideo && !onVideo ? [] : hanging} isVideo={isVideo} duration={duration} strip={phone} near={near} pointed={pointed} selected={selected} lit={lit} onPoint={point} onChoose={choose} />
    </>
  );

  // ---- the words around it ---------------------------------------------------------------------------------
  const kind = slides.length > 1 ? `Carousel of ${slides.length}` : slides[0]?.kind === "picture" ? "Picture" : "Reel";
  const shots = measured?.shots?.count;
  const facts = `${kind}${duration && isVideo ? `, ${clock(duration)}` : ""}${shots ? `, ${shots} ${shots === 1 ? "shot" : "shots"}` : ""}.`;
  const colours = (measured?.look ?? measured?.look_all)?.palette.slice(0, 6) ?? [];
  const names = (key: "moods" | "styles") => record?.look_and_feel?.[key]?.map((look) => look.name) ?? [];
  const counts = countsOf(creative, clock);
  const unknown = [
    { word: "about how it was made", list: record?.how_to_make.unknown ?? [] },
    { word: "what could not be judged", list: record?.not_assessable ?? [] },
  ].filter(({ list }) => list.length > 0);
  const path = `/api/creative/posts/${encodeURIComponent(post.shortcode)}`;
  const analyse = (again: boolean) => run("/api/creative/analyse", { shortcodes: [post.shortcode], again });

  const step = (to: AtlasPost | null, left: string, right: string, rel: string) =>
    to && (
      <Link href={`/creativity/${to.id}`} rel={rel} title={splitTitle(to.title).head}>
        {left}
        <b>{no(to.n)}</b>
        {right}
      </Link>
    );
  const steps = (
    <>
      {step(before, "before ", "", "prev")}
      {step(after, "", " after", "next")}
    </>
  );
  const contents = [
    ...sections.map(({ id, name }) => ({ id, name })),
    ...(record && research ? [{ id: "more", name: "find out more" }] : []),
    ...(unknown.length ? [{ id: "unknown", name: "what is not known" }] : []),
    ...(counts.length ? [{ id: "counts", name: "counted in it" }] : []),
  ];

  const row = (s: Statement) => {
    const key = wrongKey(s);
    return (
      <StatementRow
        key={s.n}
        s={s}
        isVideo={isVideo}
        lang={lang}
        now={s.at.filter((at) => near.includes(String(at))).join(" ")}
        pointed={pointed === s.n}
        selected={selected === s.n}
        match={!lit || lit.has(s.n)}
        wrong={wrong.has(key)}
        failed={failed === key}
      />
    );
  };
  const ruled = (id: string, name: string, children: React.ReactNode, count?: string) => (
    <section key={id} className={`atl-st-sec atl-st-sec-${id}`} id={id}>
      <h2 className="atl-st-head">
        <span className="atl-st-name">{name}</span>
        {count && <span className="atl-st-count">{count}</span>}
      </h2>
      {children}
    </section>
  );
  const more = record && research ? ruled("more", "find out more", research) : null;
  // The search for how it was made stands after what the record says about making it.
  const last = sections.findLast((section) => ["claims", "techniques", "steps", "needs"].includes(section.id))?.id;

  return (
    <div className="atl-own">
      <TopLine trail={[["creativity", "/creativity"], ["library", "/creativity"], [place ? `record ${place} of ${total}` : "no record yet"]]} steps={steps} />
      <div className="atl-rec">
        <div className="atl-steps-line">{steps}</div>
        <section className="atl-rec-board" aria-label="The reference itself">
          <div className={`atl-rec-stage ${shapeOf(ratio)}`}>
            <div className="atl-rec-notes">
              <p className="atl-note-no">
                <span className="atl-numeral">{no(print.n)}</span>
                <span className="atl-note-of">its record</span>
              </p>
              <h1 className="atl-rec-title atl-quote" lang={lang}>
                {head}
              </h1>
              {deck && (
                <p className="atl-rec-deck" lang={lang}>
                  {deck}
                </p>
              )}
              <p className="atl-rec-facts">
                {facts} By{" "}
                <a href={post.url} target="_blank" rel="noreferrer">
                  @{post.username}
                </a>
                .{post.date_saved && ` Saved ${longDate(post.date_saved)}.`}
              </p>
              <p className="atl-rec-links">
                <Link className="atl-word-btn" href={`/post/${encodeURIComponent(post.shortcode)}`}>
                  the save itself
                </Link>{" "}
                <Reference shortcode={post.shortcode} initial={creative.reference} />
                {record && creative.in_scope && (
                  <>
                    {" "}
                    <Choose shortcode={post.shortcode} />
                  </>
                )}
              </p>
            </div>
            <figure className={`atl-specimen ${shapeOf(ratio)}`} style={{ "--ar": ratio } as React.CSSProperties}>
              <div className="atl-player">
                <Frame player={player} title={head} onTime={onVideoTimeUpdate} />
                {phone && score}
              </div>
            </figure>
            <div className="atl-rec-side">
              {colours.length > 0 && <ChipList label="colours measured in it" colours={colours} />}
              <Words label="craft" list={record?.disciplines.map((craft) => craftLabel(craft).toLowerCase()) ?? []} />
              <Words label="mood" list={names("moods")} />
              <Words label="style" list={names("styles")} />
            </div>
          </div>
          <div className="atl-score">{!phone && score}</div>
        </section>

        {/* What is pressed or pointed at in a statement is read from its number. */}
        <section ref={ledger} className={words("atl-rec-ledger", basis !== null && "is-filtering")} id="statements" tabIndex={-1} aria-label="What was found in it, statement by statement" onClick={pressLedger} onMouseOver={pointAt} onMouseLeave={() => point(null)} onFocus={pointAt} onBlur={() => point(null)}>
          <header className="atl-rec-head">
            <p className="atl-rec-kind">{record ? `${ROLE_LABELS[record.role].toLowerCase()} · ${statements.length} statements` : "not analysed yet"}</p>
            <p className="atl-rec-line">{record?.one_line ?? "There is no record of this save yet."}</p>
            {record && (
              <div className="atl-legend" role="group" aria-label="How each statement is known. Choose one to dim the rest.">
                {BASES.map((key) => {
                  const count = statements.filter((s) => s.basis === key).length;
                  return (
                    count > 0 && (
                      <button key={key} type="button" className="atl-legend-b" aria-pressed={basis === key} onClick={() => setBasis(basis === key ? null : key)}>
                        <i className={`atl-bm atl-bm-${key}`} aria-hidden />
                        <span>{BASIS_WORDS[key]}</span>
                        <span className="atl-legend-n">{count}</span>
                      </button>
                    )
                  );
                })}
              </div>
            )}
            {record && (
              <nav className="atl-rec-index" aria-label="In this record">
                {contents.map(({ id, name }) => (
                  <a key={id} href={`#${id}`}>
                    {name}
                  </a>
                ))}
              </nav>
            )}
          </header>

          {creative.in_scope !== true && (
            <div className="atl-rec-say">
              <p>This save is not in the Library.</p>
              <button type="button" className="atl-act" disabled={busy} onClick={() => run(`${path}/scope`, { inScope: true })}>
                add it
              </button>
            </div>
          )}
          {running && (
            <div className="atl-rec-say" role="status">
              <p>{job === "waiting" ? "Waiting to be analysed." : "Being analysed. This takes a few minutes; you can leave the page."}</p>
            </div>
          )}
          {job === "failed" && (
            <div className="atl-rec-say">
              <Failed>Could not be analysed: {creative.error}</Failed>
            </div>
          )}
          {creative.in_scope && !record && !running && (
            <div className="atl-rec-say">
              <p>Its frames, caption and transcript are sent to Anthropic.</p>
              <button type="button" className="atl-act" disabled={busy} onClick={() => analyse(false)}>
                analyse it, for about {usd(lookUsd)}
              </button>
            </div>
          )}
          {error && (
            <div className="atl-rec-say">
              <Failed>{error}</Failed>
            </div>
          )}

          {sections.map((section) => (
            <Fragment key={section.id}>
              {ruled(section.id, section.name, section.list.map(row), `${two(section.list[0].n)} to ${two(section.list[section.list.length - 1].n)}`)}
              {section.id === last && more}
            </Fragment>
          ))}
          {!last && more}
          {unknown.length > 0 &&
            ruled(
              "unknown",
              "what is not known",
              unknown.map(({ word, list }) => (
                <div key={word} className="atl-rec-plain">
                  <span className="atl-st-kind">{word}</span>
                  {list.map((text) => (
                    <p key={text} className="atl-st-text">
                      {text}
                    </p>
                  ))}
                </div>
              ))
            )}
          {counts.length > 0 &&
            ruled(
              "counts",
              "counted in it",
              <div className="atl-rec-counts">
                <p>Counted by code, not judged. Fast camera moves can be counted as cuts.</p>
                <dl>
                  {counts.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

          {post.summary && (
            <details className="atl-rec-more">
              <summary>
                <span className="atl-st-name">the summary a model wrote</span>
              </summary>
              <div className="atl-rec-prose">
                <Summary text={post.summary} />
              </div>
            </details>
          )}
          {post.audio_transcription && post.audio_transcription.length > 40 && (
            <details className="atl-rec-more">
              <summary>
                <span className="atl-st-name">what is said in it</span>
              </summary>
              <div className="atl-rec-prose">
                <p className="atl-quote" lang={lang}>
                  {post.audio_transcription.trim()}
                </p>
              </div>
            </details>
          )}

          {(record || creative.in_scope) && (
            <div className="atl-rec-end">
              {record && (
                <p>
                  Analysed on {longDate(creative.created_at)} by {creative.model}.
                </p>
              )}
              {record && !running && creative.in_scope && (
                <button type="button" className="atl-word-btn" disabled={busy} onClick={() => analyse(true)}>
                  analyse it again, for about {usd(lookUsd)}
                </button>
              )}
              {creative.in_scope && (
                <button type="button" className="atl-word-btn" disabled={busy} onClick={() => run(`${path}/scope`, { inScope: false })}>
                  it does not belong in the Library
                </button>
              )}
            </div>
          )}

          {around.length > 1 && (
            <section className="atl-st-sec atl-rec-others">
              <h2 className="atl-st-head">
                <span className="atl-st-name">the records around it</span>
              </h2>
              {around.map((other) => (
                <Link key={other.id} className="atl-row atl-rec-row" href={`/creativity/${other.id}`} aria-current={other.id === print.id ? "page" : undefined}>
                  <span className="atl-r-no">{no(other.n)}</span>
                  <span className="atl-rec-row-pic">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {other.thumb && <img src={other.thumb} alt="" loading="lazy" width={other.w} height={other.h} />}
                  </span>
                  <span className="atl-rec-row-t">
                    <span className="atl-r-head">{splitTitle(other.title).head}</span>
                    <span className="atl-r-maker">{other.user}</span>
                  </span>
                </Link>
              ))}
            </section>
          )}
        </section>
      </div>
    </div>
  );
}
