"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import CreativeCard from "@/components/CreativeCard";
import type { CreativeCardData } from "@/lib/creative";
import { capitalized, craftLabel, creativeHref, lookName, looksHref, ROLE_LABELS } from "@/lib/creativeLabels";

const PAGE_SIZE = 60;
// Crossing other frames on the way somewhere does not change what is lit.
const LINGER_MS = 90;

/** Every reference as a small dimmed frame, many at once; the one pointed at,
 * or focused, is lit in the window beside them. Or a list that shows more text. */
export default function LibraryWall({ cards }: { cards: CreativeCardData[] }) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const [view, setView] = useState<"pictures" | "list">("pictures");
  const [litCode, setLitCode] = useState(cards[0].shortcode);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const lit = cards.find((card) => card.shortcode === litCode) ?? cards[0];

  function light(target: EventTarget, wait: number) {
    clearTimeout(timer.current);
    const code = (target as HTMLElement).closest<HTMLElement>("[data-code]")?.dataset.code;
    if (code) timer.current = setTimeout(() => setLitCode(code), wait);
  }

  return (
    <div className="scr-library" data-view={view}>
      <aside className="scr-lamp">
        <Link href={creativeHref(lit.shortcode)} tabIndex={-1} aria-hidden="true" className="scr-window">
          {lit.thumbnail && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img key={`g${lit.shortcode}`} className="scr-glow" src={lit.thumbnail} alt="" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="scr-picture" src={lit.thumbnail} alt="" />
            </>
          )}
        </Link>
        <p className="scr-lamp-line">{lit.text}</p>
        <p className="scr-facts">
          <span>@{lit.username}</span>
          {lit.role && <span>{[ROLE_LABELS[lit.role], ...lit.crafts.map(craftLabel)].join(", ")}</span>}
        </p>
        {lit.looks.length > 0 && (
          <p className="scr-facts">
            {lit.looks.slice(0, 5).map((look) => (
              <Link key={look} href={looksHref(look)}>
                {capitalized(lookName(look))}
              </Link>
            ))}
          </p>
        )}
      </aside>

      <div>
        <div data-ui="filters" className="scr-views flex" role="group" aria-label="View">
          <span>
            {Math.min(shown, cards.length)} of {cards.length}
          </span>
          <button data-ui="filter" type="button" aria-pressed={view === "pictures"} onClick={() => setView("pictures")}>
            Pictures
          </button>
          <button data-ui="filter" type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
            List
          </button>
        </div>
        <ul className="scr-wall" onMouseOver={(e) => light(e.target, LINGER_MS)} onFocus={(e) => light(e.target, 0)} onMouseLeave={() => clearTimeout(timer.current)}>
          {cards.slice(0, shown).map((card) => (
            <li key={card.shortcode} data-code={card.shortcode} data-lit={card === lit || undefined}>
              <CreativeCard card={card} />
            </li>
          ))}
        </ul>
        {cards.length > shown && (
          <p className="scr-more">
            <button data-ui="button" data-variant="secondary" type="button" onClick={() => setShown((n) => n + PAGE_SIZE)}>
              Show more ({cards.length - shown} left)
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
