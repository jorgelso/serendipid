"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { OutfitsFor as Choice } from "@/types/personal";
import { sendFeedback } from "./FeedbackChoice";

const OPTIONS: { value: Choice; label: string }[] = [
  { value: "men", label: "Men's" },
  { value: "women", label: "Women's" },
  { value: "both", label: "Both" },
];

/** Whose clothes the outfits are made from. The choice is saved; the next
 * research session makes outfits for it, and reads looks worn by anyone
 * else for what carries over. */
export default function OutfitsFor({ initial }: { initial: Choice }) {
  const router = useRouter();
  const [current, setCurrent] = useState(initial);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  async function choose(value: Choice) {
    if (value === current) return;
    const before = current;
    setCurrent(value);
    setState("busy");
    const ok = await sendFeedback({ section: "style", kind: "outfits_for", value });
    if (!ok) {
      setCurrent(before);
      return setState("failed");
    }
    setState("idle");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span data-ui="label" className="text-sm font-bold">Outfits</span>
      <div data-ui="filters" role="radiogroup" aria-label="Outfits for" className="inline-flex rounded-full bg-surface-2 p-1">
        {OPTIONS.map((option) => (
          <button data-ui="filter" data-active={current === option.value ? "true" : undefined}
            key={option.value}
            type="button"
            role="radio"
            aria-checked={current === option.value}
            disabled={state === "busy"}
            onClick={() => choose(option.value)}
            className={`rounded-full px-4 py-1.5 text-sm font-bold transition-colors ${current === option.value ? "bg-ink text-bg" : "text-ink-muted hover:text-ink"}`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {state === "failed" && <span data-ui="notice" data-tone="danger" className="text-xs text-coral-ink">Not saved. Try again.</span>}
    </div>
  );
}
