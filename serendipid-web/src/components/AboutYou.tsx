"use client";

import Link from "next/link";
import { useState } from "react";
import { useCreativeAction } from "@/lib/useCreativeAction";

export default function AboutYou({ about }: { about: string }) {
  const { run, busy, error } = useCreativeAction();
  const [text, setText] = useState(about);
  return (
    <details data-ui="section" className="mt-6 text-sm" open={!about}>
      <summary data-ui="heading" className="cursor-pointer font-bold">About you</summary>
      <p className="mt-1.5 max-w-prose text-ink-muted">
        Every idea takes this into account: what you like to make, what you own, what you don’t want. What you confirmed
        under{" "}
        <Link href="/creativity/found#taste" className="font-bold text-coral-ink">
          What you like
        </Link>{" "}
        is added.
      </p>
      <textarea data-ui="field"
        aria-label="About you"
        rows={5}
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="I take photographs with my phone and keep a journal. Nothing that needs a studio."
        className="mt-2 w-full rounded-xl border border-line bg-surface px-3 py-2 text-base leading-relaxed sm:text-sm"
      />
      <button data-ui="button" data-variant="secondary"
        type="button"
        disabled={busy || text.trim() === about.trim()}
        onClick={() => run("/api/creative/about", { text })}
        className="mt-1.5 cursor-pointer rounded-full border border-line px-4 py-1.5 font-bold hover:bg-surface-2 disabled:cursor-default disabled:opacity-40"
      >
        {text.trim() && text.trim() === about.trim() ? "Saved" : "Save"}
      </button>
      {error && <span data-ui="notice" data-tone="danger" className="ml-3 text-danger">{error}</span>}
    </details>
  );
}
