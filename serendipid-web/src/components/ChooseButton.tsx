"use client";

import { MAX_CHOSEN, useWish } from "@/lib/useWish";

function Sign({ chosen }: { chosen: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={chosen ? "M5.5 12.5l4.5 4.5 8.5-10" : "M12 5v14M5 12h14"} />
    </svg>
  );
}

/** Puts a post among those chosen for project ideas. `compact` is the round
 * version on top of a card's picture. */
export default function ChooseButton({ shortcode, compact = false }: { shortcode: string; compact?: boolean }) {
  const { has, toggle, full } = useWish();
  const chosen = has(shortcode);
  const blocked = full && !chosen;
  const title = blocked ? `${MAX_CHOSEN} posts at most` : chosen ? "Chosen for an idea. Take it out" : "Use it for an idea";
  return (
    <button data-ui="button" data-variant={compact ? "icon" : "secondary"}
      type="button"
      onClick={() => toggle(shortcode)}
      disabled={blocked}
      aria-pressed={chosen}
      aria-label={compact ? "Use for an idea" : undefined}
      title={title}
      className={
        compact
          ? `absolute left-2 top-2 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-2 transition-colors disabled:cursor-default disabled:opacity-50 ${
              chosen ? "border-bg bg-coral-ink text-bg" : "border-transparent bg-surface/90 text-ink hover:bg-surface"
            }`
          : `inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-bold transition-colors disabled:cursor-default disabled:opacity-50 ${
              chosen ? "border-coral-ink bg-coral-ink text-bg" : "border-line hover:bg-surface-2"
            }`
      }
    >
      <Sign chosen={chosen} />
      {!compact && (chosen ? "Chosen for an idea" : "Use for an idea")}
    </button>
  );
}
