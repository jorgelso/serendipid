"use client";

import Link from "next/link";
import { useState } from "react";
import { usd } from "@/lib/creativeLabels";
import { useCreativeAction, useRefreshWhile } from "@/lib/useCreativeAction";
import type { CreativeStatus } from "@/types/domain";

const BUTTON =
  "cursor-pointer rounded-full border border-line px-4 py-1.5 text-sm font-bold text-ink transition-colors hover:bg-surface-2 disabled:cursor-default disabled:opacity-50";

const posts = (n: number) => `${n} post${n === 1 ? "" : "s"}`;

/** What is still to do in the Library: posts to sort, posts to analyse, and
 * the analysis that is running. `pending` are the posts that can be queued. */
export default function CreativeStatusBar({ status, pending }: { status: CreativeStatus; pending: string[] }) {
  const { run, busy, error } = useCreativeAction();
  const [choosing, setChoosing] = useState(false);
  const [amount, setAmount] = useState(Math.min(10, pending.length));
  useRefreshWhile(status.working || status.sorting);

  const { waiting, sent, problem } = status;
  const left = Math.max(0, status.limit_usd - status.spent_usd - status.reserved_usd);
  const chosen = Math.min(amount, pending.length);
  const cost = chosen * status.look_usd;
  const amounts = [...[10, 25, 50].filter((n) => n < pending.length), pending.length];

  async function analyse() {
    if (await run("/api/creative/analyse", { shortcodes: pending.slice(0, chosen) })) setChoosing(false);
  }

  if (!pending.length && !waiting && !sent && !status.undecided && !status.sorting && !status.sort_error && !problem) {
    return null;
  }

  return (
    <div data-ui="panel" className="mb-6 space-y-3 rounded-2xl bg-surface-2 px-4 py-3 text-sm">
      {(status.undecided > 0 || status.sorting || status.sort_error) && (
        <div className="flex flex-wrap items-center gap-3">
          {status.undecided > 0 && <span>{posts(status.undecided)} not sorted yet</span>}
          <button data-ui="button" data-variant="secondary"
            type="button"
            className={BUTTON}
            disabled={busy || status.sorting}
            onClick={() => run("/api/creative/shelves/sort")}
          >
            {status.sorting ? "Sorting…" : "Sort now"}
          </button>
          {status.sort_error && <span data-ui="notice" data-tone="danger" className="text-danger">Sorting stopped: {status.sort_error}</span>}
        </div>
      )}

      {(waiting > 0 || sent > 0 || problem) && (
        <div className="flex flex-wrap items-center gap-3">
          <span data-ui="notice" data-tone="info">
            {problem === "limit"
              ? `The monthly limit of ${usd(status.limit_usd)} is reached. ${posts(waiting)} waiting.`
              : `Analysing ${posts(waiting + sent)}. This takes a few minutes; you can leave the page.`}
          </span>
          {problem === "limit" && (
            <Link data-ui="button" data-variant="quiet" href="/creativity/costs" className="font-bold text-coral-ink">
              Change the limit
            </Link>
          )}
          {problem && !status.working && (
            <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} disabled={busy} onClick={() => run("/api/creative/analyse", { shortcodes: [] })}>
              Continue
            </button>
          )}
          {waiting > 0 && (
            <button data-ui="button" data-variant="danger" type="button" className={BUTTON} disabled={busy} onClick={() => run("/api/creative/analyse", undefined, "DELETE")}>
              Cancel the {waiting} not sent yet
            </button>
          )}
          {problem && problem !== "limit" && <span data-ui="notice" data-tone="danger" className="text-danger">{problem}</span>}
        </div>
      )}

      {pending.length > 0 && !choosing && (
        <div className="flex flex-wrap items-center gap-3">
          <span>{posts(pending.length)} not analysed yet</span>
          <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} onClick={() => setChoosing(true)}>
            Analyse…
          </button>
        </div>
      )}

      {pending.length > 0 && choosing && (
        <div className="space-y-3">
          <div data-ui="filters" className="flex flex-wrap items-center gap-2" role="group" aria-label="How many posts to analyse">
            <span className="mr-1">Newest saved first:</span>
            {amounts.map((n) => (
              <button data-ui="filter"
                key={n}
                type="button"
                aria-pressed={chosen === n}
                onClick={() => setAmount(n)}
                className={`cursor-pointer rounded-full px-3.5 py-1.5 font-bold ${
                  chosen === n ? "bg-ink text-bg" : "bg-surface text-ink-muted hover:text-ink"
                }`}
              >
                {n === pending.length ? `All ${n}` : n}
              </button>
            ))}
          </div>
          <p className="max-w-prose text-ink-muted">
            Their frames, captions and transcripts are sent to Anthropic. This costs about {usd(cost)}; {usd(left)} is
            left this month.
            {cost > left && " What does not fit waits until next month, or until you raise the limit."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button data-ui="button" data-variant="primary"
              type="button"
              disabled={busy}
              onClick={analyse}
              className="cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:opacity-50"
            >
              Analyse {posts(chosen)} for about {usd(cost)}
            </button>
            <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} onClick={() => setChoosing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p data-ui="notice" data-tone="danger" className="text-danger">{error}</p>}
    </div>
  );
}
