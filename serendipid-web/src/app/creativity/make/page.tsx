import Link from "next/link";
import AboutYou from "@/components/AboutYou";
import WishForm from "@/components/WishForm";
import { fetchCreativeRounds, SerendipidApiError } from "@/lib/apiClient";
import { loadLibrary, type LibraryData } from "@/lib/creative";
import type { CreativeRound, CreativeRounds } from "@/types/domain";

// Rounds change while they are written.
export const dynamic = "force-dynamic";

function RoundRow({ round, pictures }: { round: CreativeRound; pictures: Map<string, string | null> }) {
  const { posts, brief, change } = round.request;
  const about = change ? `“${change.title}”, changed: ${change.text}` : brief;
  return (
    <li data-ui="row">
      <Link href={`/creativity/make/${round.id}`} className="group flex items-center gap-4 py-3">
        <span className="flex shrink-0 -space-x-3">
          {posts.slice(0, 4).map(({ shortcode }) => (
            <span data-ui="thumb" key={shortcode} className="block h-12 w-10 overflow-hidden rounded-md border-2 border-bg bg-surface-2">
              {pictures.get(shortcode) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={pictures.get(shortcode)!} alt="" loading="lazy" className="h-full w-full object-cover" />
              )}
            </span>
          ))}
        </span>
        <span className="min-w-0 text-sm leading-snug">
          <span className="block font-bold group-hover:text-coral-ink">
            {round.state === "working" ? "Being written" : round.state === "failed" ? "Did not work" : round.ideas.map((idea) => idea.title).join(", ")}
          </span>
          {about && <span className="line-clamp-1 text-ink-muted">{about}</span>}
        </span>
      </Link>
    </li>
  );
}

export default async function MakePage() {
  let data: [LibraryData, CreativeRounds];
  try {
    data = await Promise.all([loadLibrary({}), fetchCreativeRounds()]);
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading this page."}
      </div>
    );
  }

  const [{ cards, status }, { rounds, about, ideas_usd, mixed }] = data;
  const pictures = new Map(cards.map((card) => [card.shortcode, card.thumbnail]));
  if (!cards.length) {
    return <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">Ideas are made from analysed posts. Analyse some in the Library first.</p>;
  }
  return (
    <WishForm cards={cards} ideasUsd={ideas_usd} status={status}>
      <div className="max-w-2xl">
        <AboutYou key={about} about={about} />
        {mixed && mixed.rounds > 0 && (
          <p data-ui="notice" data-tone="info" className="mt-4 max-w-prose text-sm text-ink-muted">
            {mixed.on
              ? `From a single post, the third idea adds a post you did not pick. You kept it ${mixed.kept} of ${mixed.rounds} times; if that stays rare, the app stops writing it.`
              : `From a single post, the third idea no longer adds a post you did not pick: you kept it only ${mixed.kept} of ${mixed.rounds} times.`}
          </p>
        )}
        {rounds.length > 0 && (
          <details data-ui="disclosure" className="mt-6" open={rounds[0].state === "working"}>
            <summary className="cursor-pointer text-sm font-bold">Earlier ideas ({rounds.length})</summary>
            <ul className="mt-1 divide-y divide-line">
              {rounds.map((round) => (
                <RoundRow key={round.id} round={round} pictures={pictures} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </WishForm>
  );
}
