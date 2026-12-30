"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { $$, isPhone, squareUp } from "../lib/dom";
import { clearThreads, thread } from "../lib/threads";
import { langCode, no, splitTitle, type AtlasPost } from "../lib/words";

export interface Neighbour {
  post: AtlasPost;
  /** How similar, in percent. */
  match: number;
  /** What the two share. */
  why: string;
}

const PINNED = 5;
const DROP = [0, 26, 8, 34, 14];
/** How far under the print the thread runs level. */
const LANE = 34;

const square = (img: HTMLImageElement | null) => {
  if (img) squareUp(img);
};

/** The saves nearest to this one: a thread runs from the print to the first
 * five, and under each is how alike they are and what they share. */
export default function Kin({ list, frame }: { list: Neighbour[]; frame: HTMLElement | null }) {
  const [pointed, setPointed] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const threads = useRef<SVGSVGElement>(null);

  // One thread: down from the print, along a line above the neighbours, a pin over each.
  useEffect(() => {
    const svg = threads.current;
    const table = board.current;
    if (!svg || !table || !frame) return;
    const draw = () => {
      clearThreads(svg);
      if (isPhone()) return;
      const box = table.getBoundingClientRect();
      svg.setAttribute("width", String(box.width));
      svg.setAttribute("height", String(box.height));
      const print = frame.getBoundingClientRect();
      const from = print.left + print.width / 2 - box.left;
      for (const el of $$(".atl-kin-print", table)) {
        const picture = el.querySelector(".atl-kin-pic")!.getBoundingClientRect();
        const x = picture.left + picture.width / 2 - box.left;
        const points = [
          { x: from, y: 0 },
          { x: from, y: LANE },
          { x, y: LANE },
          { x, y: picture.top - box.top + 1 },
        ];
        thread(svg, points, "is-rest", { still: true }).dataset.id = el.dataset.id;
      }
    };
    const watch = new ResizeObserver(draw);
    watch.observe(table);
    watch.observe(frame);
    return () => watch.disconnect();
  }, [frame, list]);

  function point(id: string | null) {
    setPointed(id);
    for (const g of $$<SVGGElement>("g.atl-thread", threads.current!)) {
      g.classList.toggle("is-live", g.dataset.id === id);
      if (g.dataset.id === id) threads.current!.append(g);
    }
  }
  const pointing = (id: string) => ({
    onMouseEnter: () => point(id),
    onMouseLeave: () => point(null),
    onFocus: () => point(id),
    onBlur: () => point(null),
  });

  if (!list.length) return null;
  const pinned = list.slice(0, PINNED);
  return (
    <section className="atl-kin" aria-label="Neighbours of this save">
      <div className="atl-kin-head">
        <h2 className="atl-kin-name">neighbours</h2>
        <p className="atl-kin-say">The thread runs from this save to the {pinned.length} nearest to it. Under each is how alike they are and what the two share.</p>
      </div>
      <div className="atl-kin-board" ref={board}>
        <div className="atl-kin-row">
          {pinned.map(({ post, match, why }, k) => (
            <Link
              key={post.id}
              className={pointed === post.id ? "atl-kin-print is-pointed" : "atl-kin-print"}
              href={`/post/${post.id}`}
              data-id={post.id}
              aria-label={`${splitTitle(post.title).head}. ${match}% alike. It ${why}.`}
              style={{ marginTop: DROP[k] }}
              {...pointing(post.id)}
            >
              <span className="atl-kin-pic" style={{ aspectRatio: `${post.w} / ${post.h}` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {post.thumb && <img ref={square} src={post.thumb} alt="" width={post.w} height={post.h} />}
              </span>
              <span className="atl-kin-no atl-numeral" aria-hidden>
                {match}%
              </span>
              <span className="atl-kin-t" aria-hidden lang={langCode(post.languages)}>
                {splitTitle(post.title).head}
              </span>
              <span className="atl-kin-why" aria-hidden>
                {why}
              </span>
            </Link>
          ))}
        </div>
        <svg ref={threads} className="atl-threads atl-kin-threads" aria-hidden />
      </div>
      <div className="atl-kin-sheet">
        <div className="atl-kin-cols" aria-hidden>
          <span>no.</span>
          <span>title</span>
          <span>why it is near</span>
          <span>maker</span>
          <span>match</span>
        </div>
        <div className="atl-kin-ledger" role="list">
          {list.map(({ post, match, why }) => {
            const { head, deck } = splitTitle(post.title);
            return (
              <div key={post.id} role="listitem">
                <Link className={pointed === post.id ? "atl-row atl-kin-line is-pointed" : "atl-row atl-kin-line"} href={`/post/${post.id}`} {...pointing(post.id)}>
                  <span className="atl-r-no">{no(post.n)}</span>
                  <span className="atl-r-title" lang={langCode(post.languages)}>
                    <span className="atl-r-head">{head}</span>
                    {deck && <span className="atl-k-deck"> {deck}</span>}
                  </span>
                  <span className="atl-k-why">{why}</span>
                  <span className="atl-r-maker">{post.user}</span>
                  <span className="atl-k-match">{match}%</span>
                </Link>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
