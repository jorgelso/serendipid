"use client";

import { useState } from "react";
import { usd } from "@/lib/creativeLabels";
import { useCreativeAction, useRefreshWhile } from "@/lib/useCreativeAction";
import type { CreativeResearch, CreativeResearchAnswer, CreativeResearchList, CreativeResearchStatus } from "@/types/domain";
import ConfirmDialog from "./ConfirmDialog";

const BUTTON =
  "cursor-pointer rounded-full border border-line px-4 py-1.5 text-sm font-bold transition-colors hover:bg-surface-2 disabled:cursor-default disabled:opacity-50";
const ROWS = "mt-1.5 divide-y divide-line border-y border-line [&>li]:py-3 text-[15px] leading-relaxed";
const HEADING = "mt-6 text-sm font-bold";

const STATUS: Record<CreativeResearchStatus, string> = {
  maker: "The maker says so",
  documented: "A documented method",
  proposed: "A suggestion",
};

const day = (date: string) => new Date(date).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });

/** Where a statement comes from, with the words it rests on. */
function Source({ url, quote }: { url: string; quote: string }) {
  if (!url) return null;
  // Only web pages become links: the address was written by a model.
  const link = /^https?:\/\//.test(url) && URL.canParse(url);
  return (
    <span className="text-xs text-ink-muted">
      {link ? (
        <a href={url} target="_blank" rel="noreferrer noopener" className="font-bold text-coral-ink hover:underline">
          {new URL(url).hostname.replace(/^www\./, "")}
        </a>
      ) : url === "POST" ? (
        "The post itself"
      ) : (
        url
      )}
      : <q>{quote}</q>
    </span>
  );
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <>
      <h4 data-ui="heading" className={HEADING}>{title}</h4>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-ink-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </>
  );
}

/** Whether anything in it rests on a page or on the post itself. */
const hasSource = (answer: CreativeResearchAnswer) => [...answer.maker_says, ...answer.steps, ...answer.other_ways].some((entry) => entry.url);

function Answer({ answer }: { answer: CreativeResearchAnswer }) {
  return (
    <div className="wrap-anywhere">
      <p className="max-w-prose text-[15px] leading-relaxed">{answer.short_answer}</p>
      {!hasSource(answer) && (
        <p data-ui="notice" data-tone="info" className="mt-2 text-sm font-bold text-yellow-ink">No source was found for this. All of it is a suggestion.</p>
      )}

      <h4 data-ui="heading" className={HEADING}>What the maker says</h4>
      {answer.maker_says.length > 0 ? (
        <ul className={ROWS}>
          {answer.maker_says.map((said) => (
            <li data-ui="row" key={said.what}>
              <span className="block">{said.what}</span>
              <Source {...said} />
            </li>
          ))}
        </ul>
      ) : (
        <p data-ui="notice" data-tone="empty" className="mt-1.5 max-w-prose text-sm leading-relaxed text-ink-muted">Nothing was found. {answer.looked_for_maker}</p>
      )}

      {answer.needs.length > 0 && (
        <>
          <h4 data-ui="heading" className={HEADING}>What you need</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed">
            {answer.needs.map((need) => (
              <li key={need.what}>
                <span className="font-bold">{need.what}</span>
                {need.how_many && `: ${need.how_many}`}
                {need.basis === "estimate" && need.how_many && <span className="text-ink-muted"> (an estimate)</span>}
                {need.kind && <span className="block text-ink-muted">{need.kind}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      <h4 data-ui="heading" className={HEADING}>Steps</h4>
      <ol className={ROWS}>
        {answer.steps.map((step, i) => (
          <li data-ui="row" key={step.do} className="flex gap-3">
            <span className="w-5 shrink-0 font-display font-semibold text-ink-muted">{i + 1}</span>
            <div className="min-w-0 flex-1">
              {step.do}
              {step.settings && <span className="mt-0.5 block text-sm">{step.settings}</span>}
              {step.gives && <span className="mt-0.5 block text-sm text-ink-muted">For: {step.gives}</span>}
              <span className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span data-ui="chip" data-kind="status" className={`text-xs font-bold ${step.status === "proposed" ? "text-yellow-ink" : "text-teal-ink"}`}>{STATUS[step.status]}</span>
                <Source {...step} />
              </span>
              {step.tip && (
                <span className="mt-1.5 block text-sm text-ink-muted">
                  <span className="text-xs font-bold text-yellow-ink">Suggestion, not from the source:</span> {step.tip}
                </span>
              )}
            </div>
          </li>
        ))}
      </ol>

      {answer.small_version && (
        <>
          <h4 data-ui="heading" className={HEADING}>A small version first</h4>
          <p className="mt-1.5 max-w-prose text-sm leading-relaxed">{answer.small_version}</p>
        </>
      )}
      {answer.other_ways.length > 0 && (
        <>
          <h4 data-ui="heading" className={HEADING}>Other ways</h4>
          <ul className={ROWS}>
            {answer.other_ways.map((other) => (
              <li data-ui="row" key={other.way}>
                {other.way} {other.price !== "unknown" && <span className="text-sm font-bold">{other.price === "free" ? "Free." : "Paid."}</span>}
                {other.when_better && <span className="mt-0.5 block text-sm text-ink-muted">{other.when_better}</span>}
                {other.url ? <Source {...other} /> : <span data-ui="chip" data-kind="status" className="text-xs font-bold text-yellow-ink">{STATUS.proposed}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      <Bullets title="What is hard" items={answer.hard_parts} />
      <Bullets title="Not settled" items={answer.not_settled} />
    </div>
  );
}

function Entry({ entry, open }: { entry: CreativeResearch; open: boolean }) {
  const { run, busy, error } = useCreativeAction();
  const [deleting, setDeleting] = useState(false);
  const path = `/api/creative/research/${entry.id}`;
  const title = entry.question || "How to get this look";

  if (entry.state === "working") {
    return (
      <p data-ui="notice" data-tone="info" className="rounded-2xl bg-surface-2 px-4 py-3 text-sm" role="status">
        <span className="font-bold">{/[.?!]$/.test(title) ? title : `${title}.`}</span> Searching and reading pages, then checking every source. This takes some
        minutes; you can leave the page.
      </p>
    );
  }
  const remove = (
    <>
      <button data-ui="button" data-variant="danger" type="button" className={BUTTON} disabled={busy} onClick={() => setDeleting(true)}>
        Delete
      </button>
      {deleting && (
        <ConfirmDialog
          title="Delete what was found?"
          message="Finding it again costs money again."
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={async () => {
            await run(path, undefined, "DELETE");
            setDeleting(false);
          }}
          onCancel={() => setDeleting(false)}
        />
      )}
    </>
  );
  if (!entry.answer) {
    return (
      <div data-ui="notice" data-tone="info" className="rounded-2xl bg-surface-2 px-4 py-3 text-sm">
        <p>
          <span className="font-bold">{/[.?!]$/.test(title) ? title : `${title}.`}</span>{" "}
          {entry.state === "unchecked" ? "An answer was found and saved, but its sources were not checked, so it is not shown." : "This did not work."}{" "}
          {entry.error}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {entry.state === "unchecked" && (
            <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} disabled={busy} onClick={() => run(`${path}/check`)}>
              Check the sources
            </button>
          )}
          {remove}
        </div>
        {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-danger">{error}</p>}
      </div>
    );
  }
  return (
    <details data-ui="panel" open={open} className="group rounded-2xl border border-line bg-surface p-4">
      <summary className="cursor-pointer font-bold">{title}</summary>
      <div className="mt-3">
        <Answer answer={entry.answer} />
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs text-ink-muted">
          <span className="mr-auto">
            {entry.source === "manual"
              ? `Researched outside the app on ${day(entry.created_at)}, with the same check of every source.`
              : `Found on ${day(entry.created_at)} by ${entry.model} for ${usd(entry.usd)}.${hasSource(entry.answer) ? " Another model checked every source." : ""}`}
          </span>
          {remove}
        </div>
        {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}
      </div>
    </details>
  );
}

/** "Find out more": searches the web for how a post was made, or for a
 * question about a project, and shows what was found with its sources. */
export default function ResearchPanel({ target, list }: { target: { shortcode: string } | { projectId: number }; list: CreativeResearchList }) {
  const { run, busy, error } = useCreativeAction();
  const [question, setQuestion] = useState("");
  const working = list.research.some((entry) => entry.state === "working");
  const aboutPost = "shortcode" in target;
  const query = aboutPost ? `shortcode=${encodeURIComponent(target.shortcode)}` : `projectId=${target.projectId}`;
  useRefreshWhile(working, 5000, `/api/creative/research?${query}`);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (await run("/api/creative/research", { ...target, question })) setQuestion("");
  }

  return (
    <div className="space-y-3">
      {list.research.map((entry, i) => (
        <Entry key={entry.id} entry={entry} open={i === 0} />
      ))}
      {!working && (
        <form onSubmit={start} className="text-sm">
          <label data-ui="label" htmlFor="research-question" className="font-bold">
            {aboutPost ? "Ask something about it, or leave this empty to find out how to get this look" : "What do you want to find out for this project?"}
          </label>
          <textarea data-ui="field"
            id="research-question"
            rows={2}
            maxLength={500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={aboutPost ? "How are the photos cut out?" : "How do I bind a small book at home?"}
            className="mt-1.5 w-full max-w-prose rounded-xl border border-line bg-surface px-3 py-2 text-base sm:text-sm"
          />
          <div className="mt-1.5">
            <button data-ui="button" data-variant="primary"
              type="submit"
              disabled={busy || (!aboutPost && !question.trim())}
              className="cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:cursor-default disabled:opacity-40"
            >
              Find out for about {usd(list.usd)}
            </button>
          </div>
          <p className="mt-1.5 max-w-prose text-xs text-ink-muted">
            {!list.usd_measured && "The price is an estimate until it was used a few times. "}
            Your question can become part of a web search, so leave out anything private.
          </p>
          {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-danger">{error}</p>}
        </form>
      )}
    </div>
  );
}
