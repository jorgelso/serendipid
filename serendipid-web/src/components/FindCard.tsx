"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { capitalized, craftLabel, creativeHref, lookKey, looksHref } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import { useCreativeAction } from "@/lib/useCreativeAction";
import { MAX_CHOSEN, setWish, useWish } from "@/lib/useWish";
import type { CreativeFind } from "@/types/domain";
import { PostRef } from "./ManualLinks";

const BUTTON =
  "cursor-pointer rounded-full border px-4 py-1.5 text-sm font-bold transition-colors disabled:cursor-default disabled:opacity-50";

/** Every number in the sentence comes from counting, none from a model. */
function sentence({ kind, facts }: CreativeFind): string {
  const other = facts.liked ? "something you like" : "something you saved lately";
  if (kind === "teaches") return `A tutorial you saved explains a technique of ${other}.`;
  if (kind === "across") {
    const crafts = (facts.crafts ?? []).map(craftLabel).map((label) => label[0].toLowerCase() + label.slice(1));
    return `The same technique in ${crafts.slice(0, -1).join(", ")} and ${crafts.at(-1)}. ${facts.works} works you saved use it.`;
  }
  if (kind === "rising") {
    return `You save more of this lately: ${facts.lately} of your last ${facts.of} creative posts, ${facts.before} of the ${facts.of_before} before.`;
  }
  const month = new Date(facts.saved!).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
  return `Saved in ${month} and not opened here since. It goes with ${other}: both have ${facts.shared!.join(" and ")}.`;
}

/** One thing "Found for you" shows, with the owner's answer. */
export default function FindCard({ find, names }: { find: CreativeFind; names: PostNames }) {
  const router = useRouter();
  const { run, busy, error } = useCreativeAction();
  const { wish } = useWish();
  const posts = find.posts.filter((shortcode) => names.has(shortcode));
  const answer = (value: CreativeFind["answer"]) => run(`/api/creative/found/${find.id}`, { answer: find.answer === value ? null : value });

  function make() {
    const chosen = new Set(wish.posts.map((post) => post.shortcode));
    const added = posts.filter((shortcode) => !chosen.has(shortcode)).map((shortcode) => ({ shortcode, want: "" }));
    setWish({ ...wish, posts: [...wish.posts, ...added].slice(0, MAX_CHOSEN) });
    router.push("/creativity/make");
  }

  return (
    <article data-ui="panel" className={`rounded-2xl border border-line bg-surface p-4 ${find.answer === "dismissed" ? "opacity-60" : ""}`}>
      {find.technique && (
        <h3 data-ui="heading" className="font-display text-lg font-semibold leading-snug">
          <Link href={looksHref(lookKey("techniques", find.technique))} className="hover:text-coral-ink">
            {capitalized(find.technique)}
          </Link>
        </h3>
      )}
      <p className="mt-1 text-sm leading-relaxed">{sentence(find)}</p>
      <ul className="mt-3 space-y-2.5">
        {posts.map((shortcode) => (
          <li key={shortcode}>
            <PostRef shortcode={shortcode} names={names} href={creativeHref(shortcode)} />
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
        <button data-ui="button" data-variant="secondary"
          type="button"
          aria-pressed={find.answer === "kept"}
          disabled={busy}
          onClick={() => answer("kept")}
          className={`${BUTTON} ${find.answer === "kept" ? "border-ink bg-ink text-bg" : "border-line hover:bg-surface-2"}`}
        >
          {find.answer === "kept" ? "Kept" : "Keep"}
        </button>
        <button data-ui="button" data-variant="danger"
          type="button"
          aria-pressed={find.answer === "dismissed"}
          disabled={busy}
          onClick={() => answer("dismissed")}
          className={`${BUTTON} ${find.answer === "dismissed" ? "border-ink bg-ink text-bg" : "border-line hover:bg-surface-2"}`}
        >
          Not for me
        </button>
        <button data-ui="button" data-variant="secondary" type="button" onClick={make} className={`${BUTTON} border-line hover:bg-surface-2`}>
          Make something from these
        </button>
      </div>
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}
    </article>
  );
}
