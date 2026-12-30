"use client";

import Link from "next/link";
import { useState } from "react";
import { capitalized, craftLabel, creativeHref } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import { useCreativeAction } from "@/lib/useCreativeAction";
import type { CreativeClaim, CreativeTaste } from "@/types/domain";

const CHIP = "cursor-pointer rounded-full border px-3.5 py-1 text-sm font-bold transition-colors disabled:cursor-default disabled:opacity-50";
const MOST_PICTURES = 6;

/** "mood:calm" -> "Calm (mood)" */
function inWords(name: string): string {
  const kind = name.slice(0, name.indexOf(":"));
  const what = name.slice(name.indexOf(":") + 1);
  return kind === "craft" ? craftLabel(what) : `${capitalized(what)} (${kind})`;
}

function origin(claim: CreativeClaim): string {
  if (claim.source === "owner") return "You wrote this.";
  if (claim.source === "manual") return "Taken from your own notes on posts.";
  if (claim.library === undefined) return "Counted from the posts you like.";
  return `${claim.posts.length} of the ${claim.liked} posts you like have it, and ${claim.library} of all ${claim.of}.`;
}

function Pictures({ label, shortcodes, names }: { label: string; shortcodes: string[]; names: PostNames }) {
  const known = shortcodes.filter((shortcode) => names.has(shortcode)).slice(0, MOST_PICTURES);
  if (!known.length) return null;
  return (
    <div data-ui="pictures" className="mt-2 flex items-center gap-1.5">
      <span className="mr-1 text-xs text-ink-muted">{label}</span>
      {known.map((shortcode) => {
        const { text, thumbnail } = names.get(shortcode)!;
        return (
          <Link data-ui="thumb" key={shortcode} href={creativeHref(shortcode)} title={text} aria-label={text} className="block h-12 w-10 overflow-hidden rounded-md bg-surface-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {thumbnail && <img src={thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />}
          </Link>
        );
      })}
    </div>
  );
}

function Claim({ claim, names }: { claim: CreativeClaim; names: PostNames }) {
  const { run, busy, error } = useCreativeAction();
  const [draft, setDraft] = useState<string | null>(null);
  const path = `/api/creative/taste/${claim.id}`;

  function answer(value: "yes" | "no") {
    if (claim.id === null) run("/api/creative/taste", { name: claim.name, answer: value });
    else run(path, { answer: claim.answer === value ? null : value }, "PATCH");
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (await run(path, { text: draft!.trim() }, "PATCH")) setDraft(null);
  }

  return (
    <li data-ui="row" className="py-3.5">
      {draft === null ? (
        <p className="text-[15px] font-bold leading-snug">{claim.text ?? inWords(claim.name!)}</p>
      ) : (
        <form onSubmit={save} className="flex flex-wrap gap-2">
          <input
            data-ui="field"
            aria-label="What you like"
            autoFocus
            maxLength={300}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-1.5 text-base sm:text-sm"
          />
          <button data-ui="button" data-variant="primary" type="submit" disabled={busy || !draft.trim()} className={`${CHIP} border-ink bg-ink text-bg`}>
            Save
          </button>
          <button data-ui="button" data-variant="secondary" type="button" onClick={() => setDraft(null)} className={`${CHIP} border-line`}>
            Cancel
          </button>
        </form>
      )}
      <p className="mt-0.5 text-xs text-ink-muted">{origin(claim)}</p>
      <Pictures label="For" shortcodes={claim.posts} names={names} />
      <Pictures label="Against" shortcodes={claim.against} names={names} />
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {(["yes", "no"] as const).map((value) => (
          <button
            data-ui="button" data-variant="secondary"
            key={value}
            type="button"
            disabled={busy}
            aria-pressed={claim.answer === value}
            onClick={() => answer(value)}
            className={`${CHIP} ${claim.answer === value ? "border-ink bg-ink text-bg" : "border-line hover:bg-surface-2"}`}
          >
            {value === "yes" ? "True" : "Not true"}
          </button>
        ))}
        {claim.text !== null && draft === null && (
          <button data-ui="button" data-variant="quiet" type="button" onClick={() => setDraft(claim.text)} className="cursor-pointer px-1 text-sm font-bold text-coral-ink">
            Edit
          </button>
        )}
        {claim.text !== null && (
          <button data-ui="button" data-variant="danger" type="button" disabled={busy} onClick={() => run(path, undefined, "DELETE")} className="cursor-pointer px-1 text-sm font-bold text-ink-muted hover:text-danger">
            Remove
          </button>
        )}
      </div>
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}
    </li>
  );
}

/** What the owner seems to like, claim by claim. Only what they answer or write themselves is used. */
export default function TasteList({ taste, names }: { taste: CreativeTaste; names: PostNames }) {
  const { run, busy, error } = useCreativeAction();
  const [text, setText] = useState("");
  const missing = taste.needed - taste.liked;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await run("/api/creative/taste", { text: text.trim() })) setText("");
  }

  return (
    <section data-ui="section" aria-labelledby="taste" className="mt-14 max-w-2xl border-t border-line pt-6">
      <h2 data-ui="heading" id="taste" className="font-display text-xl font-semibold">
        What you like
      </h2>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        Guesses, each with the posts it rests on. New ideas use only the ones you call true or wrote yourself.
        {missing > 0 && ` The app starts counting when you like ${missing} more ${missing === 1 ? "post" : "posts"}: mark references, or rate posts.`}
      </p>
      {taste.claims.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {taste.claims.map((claim) => (
            <Claim key={claim.id ?? claim.name} claim={claim} names={names} />
          ))}
        </ul>
      )}
      <form onSubmit={add} className="mt-4 flex flex-wrap gap-2">
        <input
          data-ui="field"
          aria-label="Something you like"
          maxLength={300}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write something you like"
          className="min-w-0 flex-1 basis-60 rounded-xl border border-line bg-surface px-3 py-2 text-base sm:text-sm"
        />
        <button data-ui="button" data-variant="primary" type="submit" disabled={busy || !text.trim()} className={`${CHIP} border-ink bg-ink text-bg`}>
          Add
        </button>
      </form>
      <label data-ui="label" className="mt-5 flex cursor-pointer items-start gap-2.5 text-sm">
        <input
          data-ui="check"
          type="checkbox"
          checked={taste.use_boards}
          disabled={busy}
          onChange={(e) => run("/api/creative/boards", { use: e.target.checked })}
          className="mt-0.5 h-4 w-4 shrink-0 accent-ink"
        />
        <span>
          Finds about posts on my moodboards come first
          <span className="block text-ink-muted">Boards say nothing about what you like here, only which finds go first.</span>
        </span>
      </label>
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}
    </section>
  );
}
