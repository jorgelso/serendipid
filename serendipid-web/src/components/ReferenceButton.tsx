"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

function Bookmark({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d="M6.5 4h11v16.5L12 16l-5.5 4.5V4Z" />
    </svg>
  );
}

/** The owner's mark "I want to do something like this". Only this button sets
 * it. `compact` is the round version on top of a card's picture. */
export default function ReferenceButton({
  shortcode,
  initial,
  compact = false,
}: {
  shortcode: string;
  initial: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const [marked, setMarked] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    const next = !marked;
    setMarked(next);
    setBusy(true);
    setFailed(false);
    const res = await fetch(`/api/creative/posts/${encodeURIComponent(shortcode)}/reference`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference: next }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setMarked(!next);
      setFailed(true);
      return;
    }
    // Loading the page again would take an unmarked card out of "My references"
    // at once. Leaving it there lets a slip be undone.
    if (next || !new URLSearchParams(window.location.search).has("reference")) router.refresh();
  }

  const label = marked ? "Marked as a reference. Take the mark off" : "Mark as a reference";
  if (compact) {
    return (
      <button data-ui="button" data-variant="icon"
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={marked}
        aria-label={failed ? "Not saved. Mark as a reference" : "Reference"}
        title={failed ? "That was not saved. Try again." : label}
        className={`absolute right-2 top-2 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-2 transition-colors ${
          marked ? "border-bg bg-ink text-bg" : "border-transparent bg-surface/90 text-ink hover:bg-surface"
        } ${failed ? "outline-2 outline-danger" : ""}`}
      >
        <Bookmark filled={marked} />
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <button data-ui="button" data-variant="secondary"
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={marked}
        title={label}
        className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-1.5 font-bold transition-colors ${
          marked ? "border-ink bg-ink text-bg" : "border-line hover:bg-surface-2"
        }`}
      >
        <Bookmark filled={marked} />
        {marked ? "My reference" : "Mark as a reference"}
      </button>
      {failed && <span data-ui="notice" data-tone="danger" className="text-danger">That was not saved. Try again.</span>}
    </div>
  );
}
