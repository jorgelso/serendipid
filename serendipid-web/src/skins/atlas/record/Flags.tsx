"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { $$ } from "../lib/dom";
import { clearThreads, thread } from "../lib/threads";
import { useVideo } from "../player/media";
import type { Player } from "../player/usePlayer";
import { useWidth } from "../player/useWidth";
import { placeWord, words } from "./StatementRow";
import type { Statement } from "./statements";

const LANE = 19;

interface Flag {
  key: string;
  n: number;
  at: number;
}

interface FlagsProps {
  player: Player;
  /** The statements that hang here. */
  list: Statement[];
  isVideo: boolean;
  duration: number;
  /** One strip that scrolls sideways, on a phone. */
  strip: boolean;
  near: string[];
  pointed: number | null;
  selected: number | null;
  /** The numbers the legend lights, or null for all. */
  lit: Set<number> | null;
  onPoint: (n: number | null) => void;
  onChoose: (n: number, at: number) => void;
}

/** The playhead, on through the flags. */
function Head({ player }: { player: Player }) {
  const at = useVideo(player.video, (now) => (now.duration ? (now.time / now.duration) * 100 : 0));
  return <div className="atl-score-head" aria-hidden style={{ left: `${at}%` }} />;
}

/** Flags that would touch share out into lanes, one under the other, each with
 * a stem up to its moment on the ruler. */
function lanesOf(flags: Flag[], duration: number, width: number) {
  const ends: number[] = [];
  let deepest = 0;
  const placed = flags.map((flag) => {
    const w = flag.n > 9 ? 21 : 15;
    const x = Math.max(0, Math.min((flag.at / duration) * width, width - w));
    let lane = 0;
    while (ends[lane] !== undefined && ends[lane] > x) lane++;
    ends[lane] = x + w + 4;
    deepest = Math.max(deepest, lane);
    return { flag, x, y: lane * LANE + 8, w };
  });
  return { placed, height: (deepest + 1) * LANE + 12 };
}

/** The numbered flags under the ruler: each statement hangs from the moments,
 * or the slides, it was found at. */
export default function Flags({ player, list, isVideo, duration, strip, near, pointed, selected, lit, onPoint, onChoose }: FlagsProps) {
  const [measure, width] = useWidth<HTMLDivElement>(798);
  const box = useRef<HTMLDivElement>(null);
  const threads = useRef<SVGSVGElement>(null);
  // The one flag the Tab key stops at; the arrows go on from it.
  const [stop, setStop] = useState<string | null>(null);

  const flags = useMemo(
    () => list.flatMap((s) => s.at.map((at): Flag => ({ key: `${s.n}:${at}`, n: s.n, at }))).sort((a, b) => a.at - b.at || a.n - b.n),
    [list]
  );
  const lanes = isVideo && !strip && duration ? lanesOf(flags, duration, width) : null;

  // The thread that joins the moments of one statement.
  const joined = pointed ?? selected;
  useEffect(() => {
    const svg = threads.current;
    const table = box.current;
    if (!svg || !table) return;
    clearThreads(svg);
    if (joined === null || strip) return;
    const from = table.getBoundingClientRect();
    const points = $$(`.atl-flag[data-n="${joined}"]`, table)
      .map((el) => el.getBoundingClientRect())
      .map((r) => ({ x: r.left + r.width / 2 - from.left, y: r.top + r.height / 2 - from.top }))
      .sort((a, b) => a.x - b.x);
    for (let i = 1; i < points.length; i++) thread(svg, [points[i - 1], points[i]], "is-live", { still: true });
  }, [joined, strip, width, flags]);

  // On a phone the strip goes along with the playhead.
  const nearest = strip ? flags.findLast((flag) => near.includes(String(flag.at)))?.key : undefined;
  useEffect(() => {
    const el = nearest && box.current?.querySelector<HTMLElement>(`[data-key="${nearest}"]`);
    if (!el) return;
    const right = el.offsetLeft + el.offsetWidth;
    box.current!.scrollTo({ left: right < box.current!.clientWidth ? 0 : el.offsetLeft - 60 });
  }, [nearest]);

  function press(event: React.KeyboardEvent) {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const all = $$(".atl-flag", event.currentTarget)
      .map((el) => ({ el, at: el.getBoundingClientRect() }))
      .sort((a, b) => a.at.left - b.at.left || a.at.top - b.at.top)
      .map(({ el }) => el);
    all[Math.max(0, Math.min(all.length - 1, all.indexOf(event.target as HTMLElement) + by))]?.focus();
  }

  const draw = ({ key, n, at }: Flag, style?: React.CSSProperties) => (
    <button
      key={key}
      type="button"
      className={words("atl-flag", near.includes(String(at)) && "is-now", pointed === n && "is-pointed", selected === n && "is-selected", (!lit || lit.has(n)) && "is-match")}
      data-n={n}
      data-key={key}
      tabIndex={key === (stop ?? flags[0].key) ? 0 : -1}
      aria-label={`Statement ${n}, ${isVideo ? "at" : "on"} ${placeWord(at, isVideo)}`}
      style={style}
      onClick={() => onChoose(n, at)}
      onFocus={() => {
        setStop(key);
        onPoint(n);
      }}
    >
      <span className="atl-flag-n">{n}</span>
      <span className="atl-flag-at" aria-hidden>
        {placeWord(at, isVideo)}
      </span>
    </button>
  );

  if (!flags.length) return null;
  return (
    <div
      ref={box}
      className={words("atl-flags", !isVideo && "atl-flags-slides", strip && "is-strip", lit !== null && "is-filtering")}
      style={lanes ? { height: lanes.height } : undefined}
      onMouseOver={(event) => {
        const flag = (event.target as Element).closest<HTMLElement>(".atl-flag");
        onPoint(flag ? Number(flag.dataset.n) : null);
      }}
      onMouseLeave={() => onPoint(null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onPoint(null);
      }}
      onKeyDown={press}
    >
      <div ref={measure} className="atl-stems" aria-hidden>
        {lanes?.placed.map(({ flag, x, y }) => <i key={flag.key} style={{ left: x, height: y }} />)}
      </div>
      {isVideo ? (
        <>
          {strip ? flags.map((flag) => draw(flag)) : lanes?.placed.map(({ flag, x, y, w }) => draw(flag, { left: x, top: y, width: w }))}
          <Head player={player} />
        </>
      ) : (
        player.slides.map((slide, i) => (
          <div key={slide.src} className={words("atl-flag-cell", i === player.index && "is-now")}>
            {flags.filter((flag) => flag.at === i + 1).map((flag) => draw(flag))}
          </div>
        ))
      )}
      <svg ref={threads} className="atl-threads" aria-hidden />
    </div>
  );
}
