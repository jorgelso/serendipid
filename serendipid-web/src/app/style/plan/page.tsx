import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { Empty, LoadError } from "@/components/personal/Notices";
import PersonalDoc, { LabelKey, postsNamedIn } from "@/components/personal/PersonalDoc";
import TextFeedback from "@/components/personal/TextFeedback";
import { fetchPersonalDocument, fetchStylePieces } from "@/lib/personal";
import { loadPostNames } from "@/lib/postNames";

export default async function WardrobePlanPage() {
  let plan, list;
  try {
    [plan, list] = await Promise.all([fetchPersonalDocument("wardrobe_plan"), fetchStylePieces()]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!plan) return <Empty>No wardrobe plan has been written yet.</Empty>;
  const names = await loadPostNames(postsNamedIn(plan.body), new Map());
  return (
    <>
      {list.pieces.length > 0 && (
        <section className="mb-8 max-w-[46rem] rounded-2xl border border-line bg-surface px-4 py-4 sm:px-5">
          <h2 className="font-display text-lg font-semibold">The buying list</h2>
          <p className="mt-1 text-sm text-ink-muted">In the order the plan gives, one at a time. What to look for in each is in section 3 below.</p>
          <ol className="mt-3 divide-y divide-line">
            {list.pieces.map((piece) => (
              <li key={piece.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="text-sm">
                  <span className="mr-2 font-bold text-ink-muted">{piece.n}</span>
                  {piece.title}
                </span>
                <FeedbackChoice
                  section="style"
                  kind="piece"
                  target={piece.id}
                  initial={list.found[piece.id]?.value ?? null}
                  options={[
                    { value: "found", label: "Have it" },
                    { value: "skip", label: "Not for me" },
                  ]}
                />
              </li>
            ))}
          </ol>
        </section>
      )}
      <p className="mb-2 text-sm text-ink-muted">
        Version {plan.version}, written {plan.updated}.
      </p>
      <LabelKey />
      <PersonalDoc text={plan.body} names={names} contents />
      <section className="mt-10 max-w-[46rem] border-t border-line pt-6">
        <h2 className="mb-1 font-display text-lg font-semibold">Something wrong, or changed?</h2>
        <p className="mb-2 text-sm text-ink-muted">A piece that did not suit you, a shop that was not what the plan says, a budget.</p>
        <TextFeedback section="style" kind="note" placeholder="Write it as you would say it" button="Send" rows={3} />
      </section>
    </>
  );
}
