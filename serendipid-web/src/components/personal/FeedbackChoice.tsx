"use client";

import { useState } from "react";
import type { FeedbackBody } from "@/types/personal";

export async function sendFeedback(body: FeedbackBody): Promise<boolean> {
  const res = await fetch("/api/personal/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  return Boolean(res?.ok);
}

/** A few buttons of which at most one is on. Pressing the one that is on
 * takes the choice back. Every press is stored; the next research session
 * reads them. */
export default function FeedbackChoice({
  section,
  kind,
  target,
  options,
  initial,
}: {
  section: FeedbackBody["section"];
  kind: "tick" | "practice" | "mark" | "piece" | "outfit";
  target: string;
  options: { value: string; label: string }[];
  initial: string | null;
}) {
  const [current, setCurrent] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function choose(value: string) {
    const before = current;
    const next = current === value ? null : value;
    setCurrent(next);
    setBusy(true);
    setFailed(false);
    const ok = await sendFeedback({ section, kind, target, value: next ?? "clear" });
    setBusy(false);
    if (!ok) {
      setCurrent(before);
      setFailed(true);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {options.map((option) => (
        <button data-ui="button" data-variant="secondary"
          key={option.value}
          type="button"
          disabled={busy}
          aria-pressed={current === option.value}
          onClick={() => choose(option.value)}
          className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
            current === option.value ? "border-ink bg-ink text-bg" : "border-line text-ink-muted hover:border-ink hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
      {failed && <span data-ui="notice" data-tone="danger" className="text-xs text-coral-ink">Not saved. Try again.</span>}
    </span>
  );
}
