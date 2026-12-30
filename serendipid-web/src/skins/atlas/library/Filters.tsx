"use client";

import { useState } from "react";

export interface Word {
  value: string;
  label: string;
  n: number;
}

/** A line of words with their counts, one of them set. Arrow keys walk it. */
export function Words({ name, words, set, onSet, limit = Infinity, unit }: { name: string; words: Word[]; set: string; onSet: (value: string) => void; limit?: number; unit?: string }) {
  const [all, setAll] = useState(false);
  // The word for "everything" comes first and does not count.
  const shown = all ? words : words.filter((word, i) => i <= limit || word.value === set);
  return (
    <div
      className="atl-fwords"
      role="radiogroup"
      aria-label={name}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        buttons[Math.max(0, Math.min(buttons.length - 1, buttons.indexOf(event.target as HTMLButtonElement) + step))]?.focus();
      }}
    >
      {shown.map((word) => (
        <button
          key={word.value}
          type="button"
          role="radio"
          aria-checked={word.value === set}
          tabIndex={word.value === set ? 0 : -1}
          className={word.n ? "atl-fword" : "atl-fword is-none"}
          onClick={() => onSet(word.value)}
        >
          <span className="atl-fword-w">{word.label}</span>
          <span className="atl-fword-n">{word.n}</span>
        </button>
      ))}
      {words.length - 1 > limit && (
        <button type="button" className="atl-fword atl-fword-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `fewer ${unit}` : `${words.length - shown.length} more ${unit}`}
        </button>
      )}
    </div>
  );
}

/** A word that is on or off by itself. */
export function Toggle({ on, onClick, count, label, children }: { on: boolean; onClick: () => void; count?: string; label?: string; children: React.ReactNode }) {
  return (
    <button type="button" className="atl-fword atl-fword-toggle" aria-pressed={on} aria-label={label} onClick={onClick}>
      <span className="atl-fword-w">{children}</span>
      {count !== undefined && <span className="atl-fword-n">{count}</span>}
    </button>
  );
}
