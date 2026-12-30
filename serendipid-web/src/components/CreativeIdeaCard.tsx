import Link from "next/link";
import { creativeHref, SLOT_LABELS } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import type { CreativeIdea } from "@/types/domain";

// Lines that come from no post.
const OWN: Record<string, string> = { NEW: "New", KNOWN: "Craft", HIDDEN: "Hidden" };

function Thumb({ shortcode, names }: { shortcode: string; names: PostNames }) {
  const name = names.get(shortcode);
  return (
    <Link data-ui="thumb" href={creativeHref(shortcode)} title={name?.text} aria-label={name?.text ?? "Post"} className="block h-14 w-11 shrink-0 overflow-hidden rounded-lg bg-surface-2">
      {name?.thumbnail && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={name.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
      )}
    </Link>
  );
}

function PostList({ title, entries, names }: { title: string; entries: { post: string; text: string }[]; names: PostNames }) {
  const known = entries.filter((entry) => names.has(entry.post));
  if (!known.length) return null;
  return (
    <div data-ui="section" className="mt-5">
      <h4 data-ui="heading" className="text-sm font-bold">{title}</h4>
      <ul className="mt-2 space-y-2.5 text-sm leading-snug text-ink-muted">
        {known.map((entry) => (
          <li data-ui="row" key={entry.post} className="flex items-center gap-3">
            <Thumb shortcode={entry.post} names={names} />
            <span>{entry.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <p className="mt-2 text-sm leading-relaxed text-ink-muted">
      <span className="font-bold text-ink">{title}.</span> {children}
    </p>
  );
}

/** One project idea with where each part of it comes from. `children` are its buttons. */
export default function CreativeIdeaCard({
  idea,
  names,
  title = idea.title,
  children,
}: {
  idea: CreativeIdea;
  names: PostNames;
  title?: string;
  children?: React.ReactNode;
}) {
  return (
    <article data-ui="panel" className="flex flex-col rounded-2xl border border-line bg-surface p-5">
      <h3 data-ui="heading" className="font-display text-xl font-semibold leading-snug">{title}</h3>
      <p className="mt-2 text-[15px] leading-relaxed">{idea.idea}</p>

      <ul className="mt-4 divide-y divide-line border-y border-line text-sm">
        {idea.lines.map((line) => (
          <li data-ui="row" key={line.text} className="flex gap-3 py-3">
            {names.has(line.source) ? (
              <Thumb shortcode={line.source} names={names} />
            ) : (
              <span className="flex h-14 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-[11px] text-ink-muted">
                {OWN[line.source] ?? "Post"}
              </span>
            )}
            <p className="min-w-0 leading-relaxed">
              <span className="font-bold">{SLOT_LABELS[line.slot] ?? line.slot}.</span> {line.text}
              {idea.added?.includes(line.source) && <span className="block text-xs text-ink-muted">Added to the posts you picked</span>}
            </p>
          </li>
        ))}
      </ul>

      <div className="mt-2">
        <Part title="Limit">{idea.limit}</Part>
        <Part title="First hour">{idea.first_hour}</Part>
        <Part title="Needs">{idea.needs}</Part>
      </div>

      {idea.steps && idea.steps.length > 0 && (
        <details className="mt-4 text-sm">
          <summary data-ui="heading" className="cursor-pointer font-bold text-coral-ink">How to do it</summary>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 leading-relaxed">
            {idea.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {idea.other_way && <Part title="A simpler way">{idea.other_way}</Part>}
          {idea.risk && <Part title="What can go wrong">{idea.risk}</Part>}
        </details>
      )}

      <PostList title="Saved posts that teach a step" entries={(idea.help ?? []).map((e) => ({ post: e.post, text: e.teaches }))} names={names} />
      <PostList title="Left out" entries={(idea.left_out ?? []).map((e) => ({ post: e.post, text: e.why || "Not used." }))} names={names} />
      {children && <div className="mt-auto pt-5">{children}</div>}
    </article>
  );
}
