import Link from "next/link";
import { SLOT_LABELS } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import type { ManualGroup, ManualIdea, ManualPair } from "@/types/domain";

export const manualHref = (shortcode: string) => `/creativity/manual/${encodeURIComponent(shortcode)}`;

export function PostRef({
  shortcode,
  names,
  href = manualHref(shortcode),
}: {
  shortcode: string;
  names: PostNames;
  href?: string;
}) {
  const name = names.get(shortcode);
  return (
    <Link href={href} className="group inline-flex items-center gap-2 align-middle">
      {name?.thumbnail && (
        // eslint-disable-next-line @next/next/no-img-element
        <img data-ui="thumb" src={name.thumbnail} alt="" loading="lazy" className="h-11 w-9 shrink-0 rounded-md object-cover" />
      )}
      <span className="line-clamp-2 text-sm leading-snug text-ink-muted group-hover:text-coral-ink">{name?.text ?? shortcode}</span>
    </Link>
  );
}

export function IdeaCard({ idea, names }: { idea: ManualIdea; names: PostNames }) {
  const verdict = [
    idea.rank && `You ranked it ${["first", "second", "third"][idea.rank - 1]}`,
    idea.would_start && "you would start it",
  ].filter(Boolean);
  return (
    <article data-ui="panel" className="rounded-2xl border border-line bg-surface p-4">
      <h3 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{idea.title}</h3>
      <p data-ui="chip" data-kind="status" className="mt-1 text-xs font-bold text-teal-ink">{verdict.length ? `${verdict.join(", and ")}.` : "Not ranked."}</p>
      <p className="mt-2 text-sm leading-relaxed">{idea.idea}</p>
      <dl data-ui="table" className="mt-3 divide-y divide-line border-y border-line text-sm">
        {idea.lines.map((line) => (
          <div data-ui="row" key={line.slot} className="py-2.5">
            <dt className="font-bold">{SLOT_LABELS[line.slot] ?? line.slot}</dt>
            <dd className="mt-0.5 leading-relaxed">
              {line.text}
              {names.has(line.from) && (
                <span className="mt-1.5 block">
                  <PostRef shortcode={line.from} names={names} />
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm leading-relaxed text-ink-muted">
        <span className="font-bold text-ink">Limit.</span> {idea.limit}
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
        <span className="font-bold text-ink">First hour.</span> {idea.first_hour}
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
        <span className="font-bold text-ink">Needs.</span> {idea.needs}
      </p>
    </article>
  );
}

export function PairRow({ pair, names }: { pair: ManualPair; names: PostNames }) {
  return (
    <li data-ui="row" className="py-4">
      <div className="grid items-center gap-2 sm:grid-cols-2 sm:gap-6">
        <PostRef shortcode={pair.start} names={names} />
        <PostRef shortcode={pair.other} names={names} />
      </div>
      <p className="mt-2 max-w-prose text-sm leading-relaxed">
        {pair.need} {pair.effect}
      </p>
      {pair.judged === "owner: not needed" && <p data-ui="notice" data-tone="info" className="mt-1 text-xs font-bold text-yellow-ink">You found the second post unnecessary.</p>}
    </li>
  );
}

export function GroupCard({ group, names }: { group: ManualGroup; names: PostNames }) {
  return (
    <article data-ui="panel" className="rounded-2xl border border-line bg-surface p-4">
      <h3 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{group.title}</h3>
      <p data-ui="chip" data-kind="status" className={`mt-1 text-xs font-bold ${group.verdict === "accepted" ? "text-teal-ink" : "text-yellow-ink"}`}>
        {group.verdict[0].toUpperCase() + group.verdict.slice(1)} by {group.made_by}
      </p>
      {group.project && <p className="mt-2 text-sm leading-relaxed">{group.project}</p>}
      <ul data-ui="table" className="mt-3 divide-y divide-line border-y border-line text-sm">
        {group.posts.map((post) => (
          <li data-ui="row" key={post.shortcode} className="py-2.5">
            <span className="font-bold">{SLOT_LABELS[post.slot] ?? post.slot}.</span> {post.gives}
            <span className="mt-1.5 block">
              <PostRef shortcode={post.shortcode} names={names} />
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm leading-relaxed text-ink-muted">{group.why}</p>
    </article>
  );
}
