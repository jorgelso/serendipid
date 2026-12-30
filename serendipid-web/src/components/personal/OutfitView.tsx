"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { OutfitView as View } from "@/types/personal";
import { sendFeedback } from "./FeedbackChoice";

const OPTIONS: { value: View; label: string }[] = [
  { value: "drawing", label: "Drawings" },
  { value: "photos", label: "Photos" },
];

/** Switches every outfit between its drawing and real pictures. The choice is saved. */
export default function OutfitView({ initial }: { initial: View }) {
  const router = useRouter();
  const [current, setCurrent] = useState(initial);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  async function choose(value: View) {
    if (value === current) return;
    const before = current;
    setCurrent(value);
    setState("busy");
    const ok = await sendFeedback({ section: "style", kind: "outfit_view", value });
    if (!ok) {
      setCurrent(before);
      return setState("failed");
    }
    setState("idle");
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span data-ui="label" className="text-sm font-bold">Show</span>
      <div data-ui="filters" role="radiogroup" aria-label="Show outfits as" className="inline-flex rounded-full bg-surface-2 p-1">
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
