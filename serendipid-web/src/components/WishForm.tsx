"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CreativeCardData } from "@/lib/creative";
import { craftLabel, ROLE_LABELS, usd } from "@/lib/creativeLabels";
import { useCreativeAction } from "@/lib/useCreativeAction";
import { MAX_CHOSEN, setWish, useWish } from "@/lib/useWish";
import type { CreativeStatus } from "@/types/domain";

const PAGE_SIZE = 24;
const FIELD = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-base sm:text-sm";

function Picture({ card, className }: { card: CreativeCardData; className: string }) {
  return (
    <span data-ui="thumb" className={`block shrink-0 overflow-hidden bg-surface-2 ${className}`}>
      {card.thumbnail && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={card.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
      )}
    </span>
  );
}

function Picker({ cards }: { cards: CreativeCardData[] }) {
  const { has, toggle, full } = useWish();
  const [filter, setFilter] = useState("");
  const [worksOnly, setWorksOnly] = useState(true);
  const [shown, setShown] = useState(PAGE_SIZE);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const found = cards.filter((card) => {
    const text = `${card.text} ${card.username} ${card.crafts.map(craftLabel).join(" ")}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const references = found.filter((card) => card.reference);
  const others = found.filter((card) => !card.reference && (!worksOnly || card.role === "work"));

  const tiles = (list: CreativeCardData[]) => (
    <div data-ui="grid" className="mt-3 grid grid-cols-3 gap-x-2.5 gap-y-4 sm:grid-cols-4 lg:grid-cols-6">
      {list.map((card) => {
        const chosen = has(card.shortcode);
        return (
          <button
            data-ui="tile"
            key={card.shortcode}
            type="button"
            aria-pressed={chosen}
            disabled={full && !chosen}
            onClick={() => toggle(card.shortcode)}
            title={card.text}
            className="group cursor-pointer self-start text-left disabled:cursor-default disabled:opacity-40"
          >
            <span className="relative block">
              <Picture card={card} className={`aspect-[4/5] rounded-xl ${chosen ? "outline-3 outline-offset-2 outline-coral-ink" : ""}`} />
              {chosen && (
                <span data-ui="chip" data-kind="status" className="absolute left-1.5 top-1.5 rounded-full bg-coral-ink px-2 py-0.5 text-xs font-bold text-bg">Chosen</span>
              )}
            </span>
            <span className="mt-1.5 line-clamp-2 text-xs leading-snug text-ink-muted group-hover:text-ink">
              {card.role && card.role !== "work" && <span className="font-bold">{ROLE_LABELS[card.role]}. </span>}
              {card.text}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <section data-ui="section" aria-labelledby="pick" className="mt-10 border-t border-line pt-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 data-ui="heading" id="pick" className="mr-auto font-display text-xl font-semibold">
          Pick posts
        </h2>
        <input
          data-ui="field"
          type="search"
          aria-label="Filter the posts"
          placeholder="Filter by a word"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setShown(PAGE_SIZE);
          }}
          className={`${FIELD} sm:w-56`}
        />
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        To search by meaning, mood or style, use the{" "}
        <Link href="/creativity" className="font-bold text-coral-ink">
          Library
        </Link>{" "}
        and press the plus on a post.
      </p>
      {references.length > 0 && (
        <>
          <h3 data-ui="heading" className="mt-5 text-sm font-bold">My references</h3>
          {tiles(references)}
        </>
      )}
      <div data-ui="filters" role="group" aria-label="Which posts" className="mt-6 flex gap-4 text-sm font-bold">
        {[true, false].map((works) => (
          <button
            data-ui="filter"
            key={String(works)}
            type="button"
            aria-pressed={worksOnly === works}
            onClick={() => {
              setWorksOnly(works);
              setShown(PAGE_SIZE);
            }}
            className={`cursor-pointer underline-offset-4 ${worksOnly === works ? "underline" : "text-ink-muted hover:text-ink"}`}
          >
            {works ? "Finished works" : "Tutorials and tools too"}
          </button>
        ))}
      </div>
      {tiles(others.slice(0, shown))}
      {!others.length && <p data-ui="notice" data-tone="empty" className="py-8 text-center text-sm text-ink-muted">No post here contains that.</p>}
      {others.length > shown && (
        <div className="mt-6 text-center">
          <button
            data-ui="button" data-variant="secondary"
            type="button"
            onClick={() => setShown(shown + PAGE_SIZE)}
            className="cursor-pointer rounded-full border border-line px-5 py-2 text-sm font-bold hover:bg-surface-2"
          >
            Show more ({others.length - shown} left)
          </button>
        </div>
      )}
    </section>
  );
}

/** What to make ideas from: one post, several to combine, a wish, or both.
 * `cards` are the analysed posts, `children` go between the form and the posts. */
export default function WishForm({
  cards,
  ideasUsd,
  status,
  children,
}: {
  cards: CreativeCardData[];
  ideasUsd: number;
  status: CreativeStatus;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const { wish, toggle } = useWish();
  const { run, busy, error } = useCreativeAction();
  const byShortcode = new Map(cards.map((card) => [card.shortcode, card]));
  // A post hidden or taken out of the Library since it was chosen is ignored.
  const chosen = wish.posts.flatMap((post) => {
    const card = byShortcode.get(post.shortcode);
    return card ? [{ ...post, card }] : [];
  });
  const reached = status.spent_usd + status.reserved_usd >= status.limit_usd;
  const ready = chosen.length > 0 || wish.brief.trim() !== "";
  const lessonsOnly = chosen.length > 0 && !wish.brief.trim() && chosen.every(({ card }) => card.role === "tutorial" || card.role === "tool_or_resource");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const started = await run<{ id: number }>("/api/creative/ideas", {
      ...wish,
      posts: chosen.map(({ shortcode, want }) => ({ shortcode, want })),
    });
    if (!started) return;
    setWish({ posts: [], brief: "", limit: "" });
    router.push(`/creativity/make/${started.id}`);
  }

  return (
    <>
      <form onSubmit={submit} className="max-w-2xl">
        <h2 data-ui="heading" className="font-display text-xl font-semibold">
          {chosen.length > 1 ? `Combine these ${chosen.length} posts` : "Make something of your own"}
        </h2>
        {chosen.length === 0 && (
          <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
            Pick one post below, or up to {MAX_CHOSEN} to combine. Without a post, say what you want to make and the app looks for
            fitting ones among those you saved.
          </p>
        )}
        <ul className="mt-3 divide-y divide-line">
          {chosen.map(({ shortcode, want, card }) => (
            <li data-ui="row" key={shortcode} className="flex gap-3 py-3">
              <Picture card={card} className="h-20 w-16 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-3">
                  <p className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug">{card.text}</p>
                  <button
                    data-ui="button" data-variant="danger"
                    type="button"
                    onClick={() => toggle(shortcode)}
                    className="cursor-pointer text-sm font-bold text-ink-muted hover:text-coral-ink"
                  >
                    Remove
                  </button>
                </div>
                <input
                  data-ui="field"
                  aria-label={`What you want from: ${card.text}`}
                  placeholder="What do you want from it?"
                  maxLength={300}
                  value={want}
                  onChange={(e) =>
                    setWish({ ...wish, posts: wish.posts.map((post) => (post.shortcode === shortcode ? { ...post, want: e.target.value } : post)) })
                  }
                  className={`${FIELD} mt-1.5`}
                />
              </div>
            </li>
          ))}
        </ul>
        {lessonsOnly && (
          <p data-ui="notice" data-tone="info" className="mb-3 text-sm text-ink-muted">
            {chosen.length === 1 ? "This post teaches" : "These posts teach"} something. Ideas come out better when you also add a finished work, or
            say what you want to make.
          </p>
        )}

        <div className="mt-3 grid gap-3 sm:grid-cols-[3fr_2fr]">
          <label data-ui="label" className="text-sm font-bold">
            What do you want to make? <span className="font-normal text-ink-muted">Optional with a post</span>
            <input
              data-ui="field"
              value={wish.brief}
              maxLength={500}
              onChange={(e) => setWish({ ...wish, brief: e.target.value })}
              placeholder="A short film, a journal page, anything"
              className={`${FIELD} mt-1.5 font-normal`}
            />
          </label>
          <label data-ui="label" className="text-sm font-bold">
            A limit <span className="font-normal text-ink-muted">Optional</span>
            <input
              data-ui="field"
              value={wish.limit}
              maxLength={300}
              onChange={(e) => setWish({ ...wish, limit: e.target.value })}
              placeholder="One weekend, only my phone"
              className={`${FIELD} mt-1.5 font-normal`}
            />
          </label>
        </div>

        <button
          data-ui="button" data-variant="primary"
          type="submit"
          disabled={busy || !ready || reached}
          className="mt-4 cursor-pointer rounded-full bg-ink px-5 py-2 text-sm font-bold text-bg disabled:cursor-default disabled:opacity-40"
        >
          Write three ideas for about {usd(ideasUsd)}
        </button>
        {reached ? (
          <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-coral-ink">
            This month’s limit of {usd(status.limit_usd)} is reached.{" "}
            <Link href="/creativity/costs" className="font-bold underline">
              Change it on the Costs page
            </Link>
          </p>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            The analysis, caption and spoken words of the posts used are sent to Anthropic, with what you write on this page.
          </p>
        )}
        {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-sm text-danger">{error}</p>}
      </form>
      {children}
      <Picker cards={cards} />
    </>
  );
}
