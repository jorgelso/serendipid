import Link from "next/link";
import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { Empty, LoadError, Pills, PostThumbs } from "@/components/personal/Notices";
import { fetchLifePractices } from "@/lib/personal";
import { DECISION_LABELS, EVIDENCE_LABELS, GROUP_LABELS, one, withParams, type Params } from "@/lib/personalLabels";
import { loadPostNames } from "@/lib/postNames";

const SHOWS = [
  { value: "", label: "Core and keep" },
  { value: "optional", label: "Optional" },
  { value: "added", label: "Added by research" },
  { value: "drop", label: "Left out" },
  { value: "mine", label: "My choices" },
];
const CHOICES = [
  { value: "try_next", label: "Try next" },
  { value: "doing", label: "Doing it" },
  { value: "not_for_me", label: "Not for me" },
];
const DECISION_STYLE: Record<string, string> = {
  core: "bg-ink text-bg",
  keep: "bg-teal-soft text-teal-ink",
  optional: "bg-surface-2 text-ink-muted",
  drop: "bg-coral-soft text-coral-ink",
};
const CHIP = "rounded-full px-2 py-0.5 text-[11px] font-bold";

// Every practice found in the saved posts, with what was decided about it
// and why, and the ones research added because the posts leave them out.
export default async function LifeLibraryPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const current = { group: one(params.group), show: one(params.show), q: one(params.q) };
  let data;
  try {
    data = await fetchLifePractices();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const query = current.q.trim().toLowerCase();
  const inGroup = <T extends { grp: string }>(list: T[]) => list.filter((entry) => !current.group || entry.grp === current.group);
  const matches = (...parts: (string | null)[]) => !query || parts.some((part) => part?.toLowerCase().includes(query));

  const added = current.show === "added" || query ? inGroup(data.added).filter((entry) => matches(entry.id, entry.name, entry.do_this, entry.why)) : [];
  const practices = inGroup(data.practices).filter((practice) => {
    if (!matches(practice.id, practice.name, practice.do_this, practice.reason)) return false;
    if (query) return true;
    if (current.show === "added") return false;
    if (current.show === "mine") return Boolean(data.choices[practice.id]);
    if (current.show === "") return practice.decision === "core" || practice.decision === "keep";
    return practice.decision === current.show;
  });
  const order = ["core", "keep", "optional", "drop"];
  practices.sort((a, b) => order.indexOf(a.decision) - order.indexOf(b.decision));
  const names = await loadPostNames(practices.flatMap((practice) => practice.posts.slice(0, 6)), new Map());
  const groups = [{ value: "", label: "All" }, ...Object.entries(GROUP_LABELS).map(([value, label]) => ({ value, label }))];

  return (
    <>
      <p data-ui="page-intro" className="mb-4 max-w-prose text-sm text-ink-muted">
        {data.practices.length} things your saved posts tell you to do, each with a decision and its reason. Most are left out because they repeat another one,
        not because they are wrong. You do not have to do any of these: the plan picks a few.
      </p>
      <div className="space-y-2">
        <Pills options={SHOWS} current={current.show} href={(show) => withParams("/life/library", current, { show, q: "" })} />
        <Pills options={groups} current={current.group} href={(group) => withParams("/life/library", current, { group })} />
        <form action="/life/library" className="flex gap-2 pt-1">
          {current.group && <input type="hidden" name="group" value={current.group} />}
          <input data-ui="field"
            name="q"
            defaultValue={current.q}
            placeholder="Search all practices"
            className="w-full max-w-sm rounded-full border border-line bg-surface px-4 py-1.5 text-sm focus:border-ink focus:outline-none"
          />
          <button data-ui="button" data-variant="secondary" type="submit" className="rounded-full bg-surface-2 px-4 py-1.5 text-sm font-bold">
            Search
          </button>
        </form>
      </div>

      {practices.length + added.length === 0 && (
        <div className="mt-6">
          <Empty>Nothing here.</Empty>
        </div>
      )}
      <ul data-ui="grid" className="mt-6 grid gap-4 lg:grid-cols-2">
        {added.map((entry) => (
          <li data-ui="tile" key={entry.id} id={entry.id} className="rounded-2xl border border-line bg-surface px-4 py-4">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span data-ui="chip" data-kind="status" className={`${CHIP} bg-lavender-soft text-lavender-ink`}>Added by research</span>
              <span className="text-xs text-ink-muted">{GROUP_LABELS[entry.grp] ?? entry.grp}</span>
            </div>
            <h2 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{entry.name}</h2>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{entry.do_this}</p>
            <p className="mt-2 text-sm text-ink-muted">{entry.why}</p>
            <div className="mt-3">
              <FeedbackChoice section="life" kind="practice" target={entry.id} options={CHOICES} initial={data.choices[entry.id]?.value ?? null} />
            </div>
          </li>
        ))}
        {practices.map((practice) => (
          <li data-ui="tile" key={practice.id} id={practice.id} className="rounded-2xl border border-line bg-surface px-4 py-4">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span data-ui="chip" data-kind="status" className={`${CHIP} ${DECISION_STYLE[practice.decision] ?? ""}`}>{DECISION_LABELS[practice.decision] ?? practice.decision}</span>
              {EVIDENCE_LABELS[practice.evidence] && <span data-ui="chip" data-kind="status" className={`${CHIP} bg-surface-2 text-ink-muted`}>{EVIDENCE_LABELS[practice.evidence]}</span>}
              <span className="text-xs text-ink-muted">{GROUP_LABELS[practice.grp] ?? practice.grp}</span>
            </div>
            <h2 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{practice.name ?? practice.id}</h2>
            {practice.do_this && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed">{practice.do_this}</p>}
            {practice.changed && (
              <p className="mt-2 text-sm text-ink-muted">
                <span className="font-bold">Changed from the posts:</span> {practice.changed}
              </p>
            )}
            <p className="mt-2 text-sm text-ink-muted">
              <span className="font-bold">Why:</span> {practice.reason}
              {practice.merged_into && (
                <>
                  {" "}
                  <Link href={withParams("/life/library", {}, { q: practice.merged_into })} className="text-coral-ink underline">
                    See the one it was merged into
                  </Link>
                </>
              )}
            </p>
            {practice.claims.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
                {practice.claims.map((claim) => (
                  <Link data-ui="chip" data-kind="status" key={claim} href={`/life/claims?q=${claim}`} className={`${CHIP} bg-teal-soft text-teal-ink hover:underline`}>
                    checked claim
                  </Link>
                ))}
              </p>
            )}
            <div className="mt-3">
              <PostThumbs shortcodes={practice.posts} names={names} />
            </div>
            <div className="mt-3">
              <FeedbackChoice section="life" kind="practice" target={practice.id} options={CHOICES} initial={data.choices[practice.id]?.value ?? null} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
