import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { PhasePicker, ReviewForm } from "@/components/personal/NowControls";
import { Empty, LoadError } from "@/components/personal/Notices";
import PersonalDoc, { postsNamedIn } from "@/components/personal/PersonalDoc";
import { fetchLifeNow, isoWeek } from "@/lib/personal";
import { loadPostNames } from "@/lib/postNames";

// One step of the plan and nothing else. No streaks, scores or reminders:
// the plan asks for a good ordinary week, not a better system.
export default async function LifeNowPage() {
  let now;
  try {
    now = await fetchLifeNow();
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!now || !now.phase) return <Empty>No plan has been written yet.</Empty>;

  const { phase } = now;
  const week = isoWeek(new Date());
  const texts = [phase.text, ...now.always.map((part) => part.text)];
  const names = await loadPostNames(texts.flatMap(postsNamedIn), new Map());
  const weekly = phase.marks.filter((mark) => mark.period === "week");
  const once = phase.marks.filter((mark) => mark.period === "once");

  return (
    <div className="max-w-[46rem]">
      <p data-ui="page-intro" className="mb-3 text-sm text-ink-muted">Where you are in the plan. Move on when you are ready, not when a calendar says so.</p>
      <PhasePicker phases={now.phases} current={phase.id} />

      {phase.marks.length > 0 && (
        <section data-ui="section" className="mt-6 rounded-2xl border border-line bg-surface px-4 py-4 sm:px-5">
          {weekly.length > 0 && (
            <>
              <h2 data-ui="heading" className="font-display text-lg font-semibold">This week</h2>
              <ul className="mt-2 divide-y divide-line">
                {weekly.map((mark) => (
                  <li data-ui="row" key={mark.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="text-sm">{mark.label}</span>
                    <FeedbackChoice
                      key={`${mark.id}@${week}`}
                      section="life"
                      kind="tick"
                      target={`${mark.id}@${week}`}
                      initial={now.ticks[`${mark.id}@${week}`]?.value ?? null}
                      options={[
                        { value: "done", label: "Done" },
                        { value: "skipped", label: "Not this week" },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {once.length > 0 && (
            <>
              <h2 data-ui="heading" className={`font-display text-lg font-semibold ${weekly.length > 0 ? "mt-4" : ""}`}>Once</h2>
              <ul className="mt-2 divide-y divide-line">
                {once.map((mark) => (
                  <li data-ui="row" key={mark.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="text-sm">{mark.label}</span>
                    <FeedbackChoice
                      section="life"
                      kind="tick"
                      target={`${mark.id}@once`}
                      initial={now.ticks[`${mark.id}@once`]?.value ?? null}
                      options={[
                        { value: "done", label: "Done" },
                        { value: "skipped", label: "Not for me" },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-3 text-xs text-ink-muted">A week left empty counts against nothing. Nothing here is added up.</p>
        </section>
      )}

      <section className="mt-8">
        <PersonalDoc text={phase.text} names={names} />
      </section>

      <section className="mt-8 space-y-2">
        {now.always.map((part) => (
          <details data-ui="panel" key={part.label} className="rounded-2xl border border-line bg-surface px-4 py-3">
            <summary className="cursor-pointer font-bold">{part.label}</summary>
            <div className="mt-4">
              <PersonalDoc text={part.text} names={names} />
            </div>
          </details>
        ))}
        <details data-ui="panel" className="rounded-2xl border border-line bg-surface px-4 py-3">
          <summary className="cursor-pointer font-bold">The check every two weeks</summary>
          <div className="mt-3">
            <ReviewForm review={now.review} />
          </div>
        </details>
      </section>
    </div>
  );
}
