"use client";

import { useState } from "react";
import { BASIS_LABELS, clock } from "@/lib/creativeLabels";
import type { CreativeBasis, CreativePlace, CreativeStatementKind } from "@/types/domain";
import type { MediaJump } from "./MediaViewer";

// "shots.median_s" in a record -> what it is about.
const MEASURES: Record<string, string> = {
  shots: "cuts",
  look: "color and light",
  look_all: "color and light",
  camera: "camera movement",
  sound: "sound",
  duration_s: "length",
};

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function Evidence({
  basis,
  place,
  text,
  onJump,
}: {
  basis: CreativeBasis;
  place: CreativePlace;
  text: string;
  onJump: (jump: MediaJump) => void;
}) {
  // A guess must not look like something seen in the post.
  const guess = basis === "inferred" || basis === "known";
  const measure = place.measure && MEASURES[place.measure.split(".")[0]];
  const quote = place.quote && !plain(text).includes(plain(place.quote)) ? place.quote : null;
  // Several frames can fall into the same second.
  const times = place.t?.filter((time, i, all) => all.findIndex((other) => clock(other) === clock(time)) === i);
  const jumpClass =
    "cursor-pointer rounded-md bg-surface-2 px-1.5 py-0.5 font-bold tabular-nums text-ink hover:bg-ink hover:text-bg";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
      <span data-ui="chip" data-kind="status" className={`font-bold ${guess ? "text-yellow-ink" : "text-teal-ink"}`}>
        {BASIS_LABELS[basis]}
        {measure && `: ${measure}`}
      </span>
      {times?.slice(0, 6).map((time) => (
        <button data-ui="button" data-variant="secondary" key={time} type="button" className={jumpClass} onClick={() => onJump({ time })} aria-label={`Go to ${clock(time)}`}>
          {clock(time)}
        </button>
      ))}
      {place.slide?.slice(0, 6).map((slide) => (
        <button data-ui="button" data-variant="secondary" key={slide} type="button" className={jumpClass} onClick={() => onJump({ slide })}>
          Slide {slide}
        </button>
      ))}
      {quote && <q className="italic">{quote}</q>}
    </div>
  );
}

/** One statement of a record with its evidence and a way to mark it as wrong.
 * `kind` and `text` must be what the backend stores (record_statements() in
 * backend/core/db/creative.py); `children` is how the page shows it. */
export default function CreativeStatement({
  shortcode,
  kind,
  text,
  basis,
  place,
  initiallyWrong,
  onJump,
  children,
}: {
  shortcode: string;
  kind: CreativeStatementKind;
  text: string;
  basis: CreativeBasis;
  place: CreativePlace;
  initiallyWrong: boolean;
  onJump: (jump: MediaJump) => void;
  children: React.ReactNode;
}) {
  const [wrong, setWrong] = useState(initiallyWrong);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    const next = !wrong;
    setWrong(next);
    setFailed(false);
    const res = await fetch(`/api/creative/posts/${encodeURIComponent(shortcode)}/wrong`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, text, wrong: next }),
    }).catch(() => null);
    if (!res?.ok) {
      setWrong(!next);
      setFailed(true);
    }
  }

  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <div className={wrong ? "text-ink-muted line-through" : undefined}>{children}</div>
        {!wrong && <Evidence basis={basis} place={place} text={text} onJump={onJump} />}
        {failed && <p data-ui="notice" data-tone="danger" className="mt-1 text-xs text-danger">That was not saved. Try again.</p>}
      </div>
      <button data-ui="button" data-variant="quiet"
        type="button"
        onClick={toggle}
        aria-label={wrong ? "Take back: marked as wrong" : "Mark this as wrong"}
        className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs text-ink-muted hover:bg-surface-2 hover:text-ink"
      >
        {wrong ? "Undo" : "Wrong?"}
      </button>
    </div>
  );
}
