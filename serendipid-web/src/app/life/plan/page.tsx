import { Empty, LoadError } from "@/components/personal/Notices";
import PersonalDoc, { LabelKey, postsNamedIn } from "@/components/personal/PersonalDoc";
import TextFeedback from "@/components/personal/TextFeedback";
import { fetchPersonalDocument } from "@/lib/personal";
import { loadPostNames } from "@/lib/postNames";

export default async function LifePlanPage() {
  let plan;
  try {
    plan = await fetchPersonalDocument("life_plan");
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!plan) return <Empty>No plan has been written yet.</Empty>;
  const names = await loadPostNames(postsNamedIn(plan.body), new Map());
  return (
    <>
      <p data-ui="page-intro" className="mb-2 text-sm text-ink-muted">
        Version {plan.version}, written {plan.updated}.
      </p>
      <LabelKey />
      <PersonalDoc text={plan.body} names={names} contents />
      <section data-ui="section" className="mt-10 max-w-[46rem] border-t border-line pt-6">
        <h2 data-ui="heading" className="mb-1 font-display text-lg font-semibold">Something wrong, or changed?</h2>
        <p className="mb-2 text-sm text-ink-muted">Say which part and why. The next research session reads it before it touches the plan.</p>
        <TextFeedback section="life" kind="note" placeholder="For example: section 7 does not fit, I work evenings" button="Send" rows={3} />
      </section>
    </>
  );
}
