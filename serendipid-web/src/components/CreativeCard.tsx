import Link from "next/link";
import type { CreativeCardData } from "@/lib/creative";
import { clock, craftLabel, creativeHref, ROLE_LABELS } from "@/lib/creativeLabels";
import ChooseButton from "./ChooseButton";
import ReferenceButton from "./ReferenceButton";

function jobNote(card: CreativeCardData): string | null {
  if (card.job === "failed") return `Could not be analysed: ${card.error}`;
  if (card.job === "waiting") return "Waiting";
  if (card.job) return "Being analysed";
  return null;
}

/** One post in the Library. In search results, the statements that matched
 * follow, each linking to its moment. */
export default function CreativeCard({ card }: { card: CreativeCardData }) {
  const note = jobNote(card);
  const matches = card.matches.filter((match) => match.kind !== "one_line");
  return (
    <article data-ui="post-card" className="relative flex flex-col overflow-hidden rounded-2xl border border-line bg-surface">
      <Link href={creativeHref(card.shortcode)} className="group block">
        <div data-ui="post-thumb" className="aspect-[4/5] overflow-hidden bg-surface-2">
          {card.thumbnail && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={card.thumbnail}
              alt=""
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          )}
        </div>
        <p data-ui="post-title" className="px-3.5 pt-3 text-sm leading-snug line-clamp-4 group-hover:text-coral-ink">{card.text}</p>
      </Link>
      {card.role && <ChooseButton shortcode={card.shortcode} compact />}
      <ReferenceButton shortcode={card.shortcode} initial={card.reference} compact />
      <p data-ui="post-meta" className="px-3.5 pt-1.5 pb-3.5 text-xs text-ink-muted">
        {card.role && (
          <>
            <span className="font-bold">{ROLE_LABELS[card.role]}</span>
            {card.crafts.length > 0 && `, ${card.crafts.map(craftLabel).join(", ")}`}
          </>
        )}
        {note && <span data-ui={card.job === "failed" ? "notice" : "chip"} data-tone={card.job === "failed" ? "danger" : undefined} data-kind={card.job === "failed" ? undefined : "status"} className={card.job === "failed" ? "text-danger" : undefined}>{note}</span>}
      </p>
      {matches.length > 0 && (
        <ul className="border-t border-line px-3.5 py-2">
          {matches.map((match) => {
            const { t, slide } = match.place;
            return (
              <li data-ui="row" key={`${match.kind}${match.text}`} className="py-1.5 text-xs leading-snug text-ink-muted">
                <Link href={creativeHref(card.shortcode, match.place)} className="hover:text-coral-ink">
                  {(t?.length || slide?.length) && (
                    <span className="mr-1.5 font-bold text-ink">{t?.length ? clock(t[0]) : `Slide ${slide![0]}`}</span>
                  )}
                  {match.text}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
