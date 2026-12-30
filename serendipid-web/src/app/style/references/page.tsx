import Link from "next/link";
import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { Empty, LoadError, Pills } from "@/components/personal/Notices";
import { fetchStyleReferences } from "@/lib/personal";
import { RELEVANCE_LABELS, one, withParams, type Params } from "@/lib/personalLabels";
import type { StyleReference } from "@/types/personal";

const PAGE = 24;
// "Not me" is about taste: the look is a reference, and not one to follow.
// "Not a reference" is about the post: it is not about clothes, so it leaves
// the list and nothing is learned from it.
const REMOVED = "not_reference";
const MARKS = [
  { value: "love", label: "More like this" },
  { value: "not_me", label: "Not me" },
  { value: REMOVED, label: "Not a reference" },
];
const CHIP = "rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-muted";

function words(reference: StyleReference): string {
  return [
    reference.shortcode,
    reference.username,
    reference.summary,
    reference.setting_mood,
    ...reference.brands,
    ...reference.looks.flatMap((look) => [look.silhouette, ...look.aesthetic, ...look.palette, ...look.garments.flatMap((g) => [g.item, g.colour, g.material])]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

// The saved posts read for their clothes, shown by the frames they were read
// from. A mark on a look is the cheapest feedback there is: the next
// research session weighs the marked ones first.
export default async function StyleReferencesPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const current = { kind: one(params.kind), wearer: one(params.wearer), mark: one(params.mark), q: one(params.q), n: one(params.n) };
  let data;
  try {
    data = await fetchStyleReferences();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const query = current.q.trim().toLowerCase();
  const markOf = (reference: StyleReference) => data.marks[reference.shortcode]?.value ?? "";
  const kept = data.references.filter((reference) => markOf(reference) !== REMOVED);
  const removed = data.references.length - kept.length;
  const shown = data.references.filter((reference) => {
    // Removed posts are only listed on request, so that one can be put back.
    if ((markOf(reference) === REMOVED) !== (current.mark === REMOVED)) return false;
    if (query && !words(reference).includes(query)) return false;
    if (current.kind && reference.relevance !== current.kind) return false;
    if (current.wearer && !reference.looks.some((look) => look.wearer === current.wearer)) return false;
    if (current.mark === "none") return !markOf(reference);
    if (current.mark) return markOf(reference) === current.mark;
    return true;
  });
  // The posts saved for their clothes come before the ones where clothes only pass by.
  const order = Object.keys(RELEVANCE_LABELS);
  shown.sort((a, b) => order.indexOf(a.relevance) - order.indexOf(b.relevance));
  const limit = Math.max(PAGE, Number.parseInt(current.n, 10) || PAGE);
  const kinds = [{ value: "", label: "All" }, ...order.filter((kind) => kept.some((r) => r.relevance === kind)).map((value) => ({ value, label: RELEVANCE_LABELS[value] }))];
  const marked = kept.filter((reference) => markOf(reference)).length;

  return (
    <>
      <p data-ui="page-intro" className="mb-4 max-w-prose text-sm text-ink-muted">
        {kept.length} saved posts are kept as clothing references, read frame by frame. Mark the ones that are you and the ones that are not
        {marked > 0 ? ` (${marked} marked so far)` : ""}: it settles questions like warm or black faster than any questionnaire.
      </p>
      <p data-ui="hint" className="mb-4 max-w-prose text-sm text-ink-muted">
        &ldquo;Not me&rdquo; says you do not like the look. &ldquo;Not a reference&rdquo; says the post is not about clothes at all: it leaves this list, no
        outfit is made from it, and nothing about your taste is read into it.
        {removed > 0 ? ` ${removed} ${removed === 1 ? "post has" : "posts have"} been removed; they are under "Removed" below, where one can be put back.` : ""}
      </p>
      <div className="space-y-2">
        <Pills options={kinds} current={current.kind} href={(kind) => withParams("/style/references", current, { kind, n: "" })} />
        <Pills
          options={[
            { value: "", label: "Anyone" },
            { value: "man", label: "Worn by men" },
            { value: "woman", label: "Worn by women" },
          ]}
          current={current.wearer}
          href={(wearer) => withParams("/style/references", current, { wearer, n: "" })}
        />
        <Pills
          options={[
            { value: "", label: "Marked or not" },
            { value: "none", label: "Not marked yet" },
            { value: "love", label: "More like this" },
            { value: "not_me", label: "Not me" },
            ...(removed > 0 ? [{ value: REMOVED, label: `Removed (${removed})` }] : []),
          ]}
          current={current.mark}
          href={(mark) => withParams("/style/references", current, { mark, n: "" })}
        />
        <form action="/style/references" className="flex gap-2 pt-1">
          {current.kind && <input type="hidden" name="kind" value={current.kind} />}
          {current.wearer && <input type="hidden" name="wearer" value={current.wearer} />}
          <input data-ui="field"
            name="q"
            defaultValue={current.q}
            placeholder="Search: loafers, linen, navy, an account"
            className="w-full max-w-sm rounded-full border border-line bg-surface px-4 py-1.5 text-sm focus:border-ink focus:outline-none"
          />
          <button data-ui="button" data-variant="secondary" type="submit" className="rounded-full bg-surface-2 px-4 py-1.5 text-sm font-bold">
            Search
          </button>
        </form>
      </div>

      {shown.length === 0 && (
        <div className="mt-6">
          <Empty>Nothing here.</Empty>
        </div>
      )}
      <ul data-ui="grid" className="mt-6 grid gap-5 md:grid-cols-2">
        {shown.slice(0, limit).map((reference) => {
          const aesthetics = [...new Set(reference.looks.flatMap((look) => look.aesthetic))].slice(0, 5);
          return (
            <li data-ui="tile" key={reference.shortcode} className="overflow-hidden rounded-2xl border border-line bg-surface">
              {reference.sheets[0] && (
                <Link data-ui="thumb" href={`/post/${reference.shortcode}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/personal/frames/${reference.shortcode}/${reference.sheets[0]}`}
                    alt={`Frames of the post by ${reference.username ?? "an account"}`}
                    loading="lazy"
                    className="w-full bg-surface-2"
                  />
                </Link>
              )}
              <div className="space-y-2.5 px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  {reference.username && <span className="font-bold text-ink">@{reference.username}</span>}
                  <span>{RELEVANCE_LABELS[reference.relevance] ?? reference.relevance}</span>
                </div>
                <p className="text-sm leading-relaxed">{reference.summary}</p>
                {aesthetics.length > 0 && (
                  <p className="flex flex-wrap gap-1.5">
                    {aesthetics.map((aesthetic) => (
                      <Link data-ui="chip" data-kind="tag" key={aesthetic} href={withParams("/style/references", {}, { q: aesthetic })} className={`${CHIP} hover:text-ink`}>
                        {aesthetic}
                      </Link>
                    ))}
                  </p>
                )}
                <FeedbackChoice section="style" kind="mark" target={reference.shortcode} options={MARKS} initial={markOf(reference) || null} />
                {reference.looks.length > 0 && (
                  <details data-ui="disclosure" className="text-sm">
                    <summary className="cursor-pointer font-bold text-ink-muted">
                      {reference.looks.length} {reference.looks.length === 1 ? "outfit" : "outfits"}, piece by piece
                    </summary>
                    <ol className="mt-2 space-y-3">
                      {reference.looks.map((look) => (
                        <li key={look.n}>
                          <p className="text-xs text-ink-muted">
                            {[look.at, look.wearer, look.silhouette, look.palette.join(", ")].filter(Boolean).join(" · ")}
                          </p>
                          {look.carry && (
                            <p data-ui="notice" data-tone="info" className="mt-1 rounded-xl bg-coral-soft px-3 py-1.5 text-coral-ink">
                              <span className="font-bold">What carries over to {look.carry.audience === "men" ? "men's" : "women's"} clothes: </span>
                              {look.carry.carries} {look.carry.translation}
                            </p>
                          )}
                          <ul className="mt-1 space-y-0.5">
                            {look.garments.map((garment, index) => (
                              <li key={index}>
                                <span className="text-ink-muted">{garment.slot}:</span> {[garment.colour, garment.material, garment.item].filter(Boolean).join(" ")}
                                {garment.fit ? <span className="text-ink-muted"> ({garment.fit})</span> : null}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length > limit && (
        <Link data-ui="button" data-variant="secondary" href={withParams("/style/references", current, { n: String(limit + PAGE) })} scroll={false} className="mt-6 inline-block rounded-full bg-surface-2 px-5 py-2 text-sm font-bold">
          Show more ({shown.length - limit} left)
        </Link>
      )}
    </>
  );
}
