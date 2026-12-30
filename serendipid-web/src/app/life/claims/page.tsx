import Link from "next/link";
import { Empty, LoadError, Pills, PostThumbs } from "@/components/personal/Notices";
import { fetchLifeClaims } from "@/lib/personal";
import {
  ACT_LABELS,
  GROUP_LABELS,
  PILE_STYLE,
  VERDICT_LABELS,
  WORTH_BASIS,
  WORTH_LABELS,
  WORTH_STYLE,
  one,
  verdictPile,
  withParams,
  type Params,
} from "@/lib/personalLabels";
import { loadPostNames } from "@/lib/postNames";
import type { CheckedClaim } from "@/types/personal";

const PAGE = 40;
const CHIP = "rounded-full px-2 py-0.5 text-[11px] font-bold";
const SEVERITY = ["false", "misattributed", "unsupported", "overstated", "mixed", "mostly_supported", "supported"];
const WORTH_ORDER = Object.keys(WORTH_LABELS);

/** The verdict on the claim's wording that stands now: the second look's when there is one. */
const standing = (claim: CheckedClaim) => claim.second?.verdict ?? claim.verdict;

function Verdict({ verdict }: { verdict: string }) {
  return <span data-ui="chip" data-kind="status" className={`${CHIP} ${PILE_STYLE[verdictPile(verdict)]}`}>{VERDICT_LABELS[verdict] ?? verdict}</span>;
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <p className="mt-2 text-sm leading-relaxed">
      <span className="font-bold">{label}</span> {children}
    </p>
  );
}

type Source = { url: string; title: string; year: number | null; says: string; opened: boolean };

function Sources({ sources, label }: { sources: Source[]; label: string }) {
  if (sources.length === 0) return null;
  return (
    <details data-ui="disclosure" className="mt-3 text-sm">
      <summary className="cursor-pointer font-bold text-ink-muted">
        {sources.length} {sources.length === 1 ? "source" : "sources"} {label}
      </summary>
      <ul className="mt-2 space-y-2">
        {sources.map((source) => (
          <li key={source.url + source.title}>
            <a href={source.url} target="_blank" rel="noreferrer" className="text-coral-ink underline">
              {source.title}
            </a>
            {source.year ? ` (${source.year})` : ""}
            {!source.opened && <span className="text-ink-muted"> , not opened in full</span>}
            <span className="block text-ink-muted">{source.says}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What was checked about the claim as worded: the first check and, where there is one, the second look. */
function TheCheck({ claim }: { claim: CheckedClaim }) {
  return (
    <>
      <p className="mt-2 text-sm leading-relaxed">{claim.finding}</p>
      {claim.second && (
        <div data-ui="panel" className="mt-3 rounded-xl bg-surface-2 px-3 py-3 text-sm leading-relaxed">
          <p className="font-bold">
            Second look: {VERDICT_LABELS[claim.second.verdict]?.toLowerCase() ?? claim.second.verdict}. {ACT_LABELS[claim.second.act]}.
          </p>
          <p className="mt-1.5">
            <span className="font-bold">What the post says:</span> {claim.second.said}
          </p>
          {claim.second.extraction_fair !== "yes" && claim.second.fairer_claim && (
            <p className="mt-1.5">
              <span className="font-bold">Our first wording was {claim.second.extraction_fair === "no" ? "unfair" : "too strong"}. Fairer:</span>{" "}
              {claim.second.fairer_claim}
            </p>
          )}
          <p className="mt-1.5">{claim.second.why}</p>
          {claim.second.judge_note && (
            <p className="mt-1.5 text-ink-muted">
              <span className="font-bold">Independent judge:</span> {claim.second.judge_note}
            </p>
          )}
          {!claim.second.judged && <p className="mt-1.5 text-ink-muted">Not yet settled by the independent judge.</p>}
        </div>
      )}
      <Sources sources={claim.sources} label="read for the claim" />
    </>
  );
}

// What the saved posts ask you to do, and whether it is worth doing. A wrong
// name, number, study or explanation does not count against a post: the check
// of the claim as worded is kept, folded away under each entry.
export default async function LifeClaimsPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const current = { view: one(params.view), group: one(params.group), q: one(params.q), n: one(params.n) };
  let data;
  try {
    data = await fetchLifeClaims();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const query = current.q.trim().toLowerCase();
  const rated = data.claims.filter((claim) => claim.worth);
  const second = data.claims.filter((claim) => claim.second);
  const changed = second.filter((claim) => verdictPile(claim.second!.verdict) !== verdictPile(claim.verdict));
  const piles = { held: 0, stretched: 0, failed: 0 };
  for (const claim of data.claims) piles[verdictPile(standing(claim))] += 1;

  const worthViews = [
    { value: "", label: "All", count: data.claims.length },
    ...WORTH_ORDER.map((rating) => ({ value: rating, label: WORTH_LABELS[rating], count: rated.filter((claim) => claim.worth!.rating === rating).length })).filter(
      (view) => view.count > 0
    ),
    { value: "harm", label: "Could do harm", count: data.claims.filter((claim) => claim.harm === "real").length },
  ];
  const wordingViews = [
    { value: "held", label: "Claim holds", count: piles.held },
    { value: "stretched", label: "Claim stretched", count: piles.stretched },
    { value: "failed", label: "Claim does not hold", count: piles.failed },
    ...(second.length > 0 ? [{ value: "second", label: "Looked at twice", count: second.length }, { value: "changed", label: "Changed on the second look", count: changed.length }] : []),
    { value: "creators", label: "By creator" },
  ];
  const groups = [{ value: "", label: "All" }, ...Object.entries(GROUP_LABELS).map(([value, label]) => ({ value, label }))];

  const shown = data.claims
    .filter((claim) => {
      if (query) {
        return [claim.id, claim.claim, claim.finding, claim.practical, claim.worth?.practice, claim.worth?.how, claim.worth?.real_name].some((part) =>
          part?.toLowerCase().includes(query)
        );
      }
      if (current.group && claim.grp !== current.group) return false;
      if (current.view === "harm") return claim.harm === "real";
      if (current.view === "second") return Boolean(claim.second);
      if (current.view === "changed") return changed.includes(claim);
      if (current.view === "held" || current.view === "stretched" || current.view === "failed") return verdictPile(standing(claim)) === current.view;
      if (WORTH_ORDER.includes(current.view)) return claim.worth?.rating === current.view;
      return true;
    })
    .sort(
      (a, b) =>
        Number(b.harm === "real") - Number(a.harm === "real") ||
        WORTH_ORDER.indexOf(a.worth?.rating ?? "nothing_to_do") - WORTH_ORDER.indexOf(b.worth?.rating ?? "nothing_to_do") ||
        SEVERITY.indexOf(standing(b)) - SEVERITY.indexOf(standing(a))
    );
  const limit = Math.max(PAGE, Number.parseInt(current.n, 10) || PAGE);
  const page = shown.slice(0, limit);
  const names = await loadPostNames(page.flatMap((claim) => claim.posts.slice(0, 4)), new Map());
  const view = query ? "" : current.view;
  const worthDoing = rated.filter((claim) => claim.worth!.rating === "do_as_shown" || claim.worth!.rating === "do_with_change").length;

  return (
    <>
      <p data-ui="page-intro" className="mb-4 max-w-prose text-sm text-ink-muted">
        {rated.length > 0 ? (
          <>
            What {data.claims.length} of the claims in your saved posts ask you to do, and whether it is worth doing: {worthDoing} are, as shown or with one
            change. A wrong name, number, study or explanation does not count against a post here. The check of each claim as worded is kept under it.
          </>
        ) : (
          <>
            {data.claims.length} claims from your saved posts were checked against studies and official sources. A claim that is stretched is often still
            worth acting on in a smaller form; each one says what to do with it.
          </>
        )}
      </p>
      <div className="space-y-2">
        <Pills options={worthViews} current={wordingViews.some((option) => option.value === view) ? "none" : view} href={(next) => withParams("/life/claims", current, { view: next, q: "", n: "" })} />
        <Pills options={wordingViews} current={view} href={(next) => withParams("/life/claims", current, { view: next, q: "", n: "" })} />
        {current.view !== "creators" && (
          <>
            <Pills options={groups} current={current.group} href={(group) => withParams("/life/claims", current, { group, q: "", n: "" })} />
            <form action="/life/claims" className="flex gap-2 pt-1">
              <input data-ui="field"
                name="q"
                defaultValue={current.q}
                placeholder="Search"
                className="w-full max-w-sm rounded-full border border-line bg-surface px-4 py-1.5 text-sm focus:border-ink focus:outline-none"
              />
              <button data-ui="button" data-variant="secondary" type="submit" className="rounded-full bg-surface-2 px-4 py-1.5 text-sm font-bold">
                Search
              </button>
            </form>
          </>
        )}
      </div>

      {current.view === "creators" && !query ? (
        <div className="mt-6 max-w-2xl overflow-x-auto">
          <p className="mb-3 text-sm text-ink-muted">
            How each creator&apos;s claims came out as worded, by the latest reading. This counts numbers and named studies, not whether the advice is worth
            following. A creator with few claims tells you little; read the counts, not a ranking.
          </p>
          <table data-ui="table" className="w-full border-collapse text-sm">
            <thead>
              <tr data-ui="row">
                {["Creator", "Checked", "Held", "Stretched", "Did not hold"].map((heading, index) => (
                  <th key={heading} className={`border-b-2 border-line px-2 py-1.5 font-bold ${index === 0 ? "text-left" : "text-right"}`}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.creators.filter((creator) => creator.claims >= 3).map((creator) => (
                <tr data-ui="row" key={creator.creator}>
                  <td className="border-b border-line px-2 py-1.5">@{creator.creator}</td>
                  {[creator.claims, creator.held, creator.stretched, creator.failed].map((count, index) => (
                    <td key={index} className="border-b border-line px-2 py-1.5 text-right tabular-nums">
                      {count}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {page.length === 0 && (
            <div className="mt-6">
              <Empty>Nothing here.</Empty>
            </div>
          )}
          <ul className="mt-6 max-w-[52rem] space-y-4">
            {page.map((claim) => {
              const worth = claim.worth;
              const practice = worth?.practice?.replace(/^nothing: /i, "");
              return (
                <li data-ui="panel" key={claim.id} id={claim.id} className="rounded-2xl border border-line bg-surface px-4 py-4">
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    {worth ? <span data-ui="chip" data-kind="status" className={`${CHIP} ${WORTH_STYLE[worth.rating]}`}>{WORTH_LABELS[worth.rating]}</span> : <Verdict verdict={standing(claim)} />}
                    {claim.harm === "real" && <span data-ui="chip" data-kind="status" className={`${CHIP} bg-coral text-white`}>Could do harm</span>}
                    <span className="text-xs text-ink-muted">{GROUP_LABELS[claim.grp] ?? claim.grp}</span>
                  </div>
                  {worth ? (
                    <>
                      <h2 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{practice || claim.claim}</h2>
                      {worth.real_name && worth.real_name !== "none" && <p className="mt-1 text-xs text-ink-muted">Known as: {worth.real_name}</p>}
                      {worth.rating === "do_with_change" && worth.change && worth.change !== worth.how && <Line label="The change:">{worth.change}</Line>}
                      {worth.rating === "skip" && worth.instead && <Line label="Instead:">{worth.instead}</Line>}
                      {worth.how && <Line label={worth.rating === "nothing_to_do" ? "About it:" : "How:"}>{worth.how}</Line>}
                      {worth.expect && <Line label="What to expect:">{worth.expect}</Line>}
                      <details data-ui="disclosure" className="mt-3 text-sm">
                        <summary className="cursor-pointer font-bold text-ink-muted">
                          Why, and the claim as worded ({VERDICT_LABELS[standing(claim)]?.toLowerCase() ?? standing(claim)})
                        </summary>
                        {worth.evidence && (
                          <Line label="What studies of the practice found:">
                            {worth.evidence}
                            {worth.strength ? ` Evidence: ${worth.strength}.` : ""}
                          </Line>
                        )}
                        {worth.judge_note && (
                          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                            <span className="font-bold">Independent judge:</span> {worth.judge_note}
                          </p>
                        )}
                        <p className="mt-2 text-xs text-ink-muted">{WORTH_BASIS[worth.basis]}</p>
                        <Sources sources={worth.sources} label="read for the practice" />
                        <p className="mt-4 text-sm leading-relaxed">
                          <span className="font-bold">The claim, as we wrote it down:</span> {claim.claim}{" "}
                          <span className="whitespace-nowrap">
                            <Verdict verdict={standing(claim)} />
                          </span>
                          {claim.second && claim.second.verdict !== claim.verdict && (
                            <span className="text-xs text-ink-muted"> first check: {VERDICT_LABELS[claim.verdict]?.toLowerCase() ?? claim.verdict}</span>
                          )}
                        </p>
                        <TheCheck claim={claim} />
                      </details>
                    </>
                  ) : (
                    <>
                      <h2 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{claim.claim}</h2>
                      <Line label="What to do with it:">{claim.second?.kernel && claim.second.kernel !== "nothing" ? claim.second.kernel : claim.practical}</Line>
                      <TheCheck claim={claim} />
                    </>
                  )}
                  <div className="mt-3">
                    <PostThumbs shortcodes={claim.posts} names={names} max={4} />
                  </div>
                </li>
              );
            })}
          </ul>
          {shown.length > limit && (
            <Link data-ui="button" data-variant="secondary"
              href={withParams("/life/claims", current, { n: String(limit + PAGE) })}
              scroll={false}
              className="mt-6 inline-block rounded-full bg-surface-2 px-5 py-2 text-sm font-bold"
            >
              Show more ({shown.length - limit} left)
            </Link>
          )}
        </>
      )}
    </>
  );
}
