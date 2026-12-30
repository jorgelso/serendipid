"use client";

import { useRouter } from "next/navigation";
import { useCreativeAction, useRefreshWhile } from "@/lib/useCreativeAction";
import { setWish } from "@/lib/useWish";
import type { CreativeRound } from "@/types/domain";

/** Waits for a round's ideas, and starts the next one from the same posts. */
export default function RoundControls({ round }: { round: CreativeRound }) {
  const router = useRouter();
  const { run, busy, error } = useCreativeAction();
  const { posts, brief, limit, change } = round.request;
  useRefreshWhile(round.state === "working", 3000);

  async function again() {
    const started = await run<{ id: number }>("/api/creative/ideas", { posts, brief, limit });
    if (started) router.push(`/creativity/make/${started.id}`);
  }

  function edit() {
    setWish({ posts, brief, limit });
    router.push("/creativity/make");
  }

  if (round.state === "working") {
    return (
      <p data-ui="notice" data-tone="info" role="status" className="mt-6 rounded-2xl bg-surface-2 px-4 py-3 text-sm">
        Writing. This takes one to two minutes; you can leave the page.
      </p>
    );
  }
  const button = "cursor-pointer rounded-full border border-line px-4 py-1.5 font-bold transition-colors hover:bg-surface-2 disabled:opacity-50";
  return (
    <div className="mt-6 text-sm">
      {round.state === "failed" && <p data-ui="notice" data-tone="danger" className="mb-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-coral-ink">{round.error}</p>}
      <div className="flex flex-wrap gap-2">
        <button data-ui="button" data-variant="secondary" type="button" className={button} onClick={edit}>
          Change the posts or the wish
        </button>
        {!change && (
          <button data-ui="button" data-variant="secondary" type="button" className={button} disabled={busy} onClick={again}>
            {round.state === "failed" ? "Try again" : "Three more ideas"}
          </button>
        )}
      </div>
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-danger">{error}</p>}
    </div>
  );
}
