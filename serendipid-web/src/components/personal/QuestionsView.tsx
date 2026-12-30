import { fetchPersonalQuestions } from "@/lib/personal";
import type { PersonalQuestion, PersonalSection } from "@/types/personal";
import { Empty, LoadError } from "./Notices";
import TextFeedback from "./TextFeedback";

/** What the research could not know and asks the owner. Answers are stored
 * for the next session, which then rewrites the plan with them. */
export default async function QuestionsView({ section }: { section: PersonalSection }) {
  let questions;
  try {
    questions = await fetchPersonalQuestions(section);
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (questions.length === 0) return <Empty>No open questions.</Empty>;
  const answered = (question: PersonalQuestion) => question.status === "answered" || Boolean(question.answer);
  const open = questions.filter((question) => !answered(question)).length;
  // The general questions come with the app and suit anyone. A research
  // session may add follow-ups about this collection; those live in its
  // workspace, like every answer, and never in the app's code.
  const groups = [
    { title: "", note: "", questions: questions.filter((question) => question.source !== "research") },
    {
      title: "Follow-ups from the research on your saved posts",
      note: "Asked by a research session about your own collection. They are kept on this computer with your answers.",
      questions: questions.filter((question) => question.source === "research"),
    },
  ].filter((group) => group.questions.length > 0);
  return (
    <div className="max-w-[46rem]">
      <p data-ui="page-intro" className="mb-6 text-sm text-ink-muted">
        {open} of {questions.length} still open. Each answer turns a guess in the plan into a fact. Short answers are fine and anything can be skipped. Your
        answers are stored in your own research folder on this computer, where the next research session reads them and rewrites the plan.
      </p>
      {groups.map((group) => (
        <div key={group.title}>
          {group.title && (
            <div className="mb-5 mt-10 border-t border-line pt-6">
              <h2 data-ui="heading" className="font-display text-xl font-semibold">{group.title}</h2>
              <p className="mt-1 text-sm text-ink-muted">{group.note}</p>
            </div>
          )}
          {[...new Set(group.questions.map((question) => question.heading))].map((heading) => (
            <section data-ui="section" key={heading} className="mb-8">
              <h3 data-ui="heading" className="mb-3 font-display text-lg font-semibold">{heading}</h3>
              <ul className="space-y-5">
                {group.questions
                  .filter((question) => question.heading === heading)
                  .map((question) => (
                    <li data-ui="row" key={question.id}>
                      <p className="mb-1 text-sm font-bold leading-relaxed">{question.text}</p>
                      {question.why && <p className="mb-1.5 text-xs leading-relaxed text-ink-muted">{question.why}</p>}
                      {question.recorded && (
                        <p data-ui="notice" data-tone="ok" className="mb-1.5 rounded-xl bg-teal-soft px-3 py-1.5 text-sm text-teal-ink">
                          <span className="font-bold">{question.status === "answered" ? "You said" : "You said so far"}:</span> {question.recorded}
                        </p>
                      )}
                      <TextFeedback
                        section={section}
                        kind="answer"
                        target={question.id}
                        initial={question.answer ?? ""}
                        choices={question.choices}
                        placeholder={question.recorded ? "Add to it or correct it" : "Your answer"}
                      />
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      ))}
      <section data-ui="section" className="mt-10 border-t border-line pt-6">
        <h2 data-ui="heading" className="mb-1 font-display text-lg font-semibold">Anything else</h2>
        <p className="mb-2 text-sm text-ink-muted">Something that changed, something the plan got wrong, something you want looked into.</p>
        <TextFeedback section={section} kind="note" placeholder="Write it as you would say it" button="Send" rows={3} />
      </section>
    </div>
  );
}
