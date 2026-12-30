"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { LifeNow } from "@/types/personal";
import { sendFeedback } from "./FeedbackChoice";

/** Which step of the plan the owner is at. Only they move it. */
export function PhasePicker({ phases, current }: { phases: LifeNow["phases"]; current: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function choose(id: string) {
    if (id === current) return;
    setBusy(id);
    if (await sendFeedback({ section: "life", kind: "phase", value: id })) router.refresh();
    setBusy(null);
  }

  return (
    <div className="-mx-5 flex gap-1.5 overflow-x-auto px-5 sm:mx-0 sm:flex-wrap sm:px-0">
      {phases.map((phase, index) => (
        <button data-ui="button" data-variant="secondary"
          key={phase.id}
          type="button"
          disabled={busy !== null}
          aria-pressed={phase.id === current}
          onClick={() => choose(phase.id)}
          className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors ${
            phase.id === current ? "bg-ink text-bg" : "bg-surface-2 text-ink-muted hover:text-ink"
          }`}
        >
          <span className="mr-1.5 font-normal">{index + 1}</span>
          {phase.label}
        </button>
      ))}
    </div>
  );
}

const DAY = 86_400_000;

/** The check made every two weeks: the plan's own yes or no questions, what
 * to do with the active thing, and a line for the next session. No score is
 * shown, and nothing is counted. */
export function ReviewForm({ review }: { review: LifeNow["review"] }) {
  const router = useRouter();
  const questions = review.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  // Read once when the form appears; a clock read during render would differ between server and browser.
  const [openedAt] = useState(() => Date.now());
  const last = review.past[0];
  const days = last ? Math.floor((openedAt - new Date(last.at).getTime()) / DAY) : null;
  const complete = questions.every((question) => answers[question.id]);

  async function save() {
    setState("busy");
    const ok = await sendFeedback({ section: "life", kind: "review", value: JSON.stringify({ ...answers, decision }), note });
    setState(ok ? "done" : "failed");
    if (ok) {
      setAnswers({});
      setDecision("");
      setNote("");
      router.refresh();
    }
  }

  const pill = (on: boolean) =>
    `rounded-full border px-3 py-1 text-xs font-bold transition-colors ${on ? "border-ink bg-ink text-bg" : "border-line text-ink-muted hover:border-ink hover:text-ink"}`;

  return (
    <div>
      <p className="text-sm text-ink-muted">
        {days === null ? "Not answered yet." : days === 0 ? "Answered today." : `Last answered ${days} ${days === 1 ? "day" : "days"} ago.`}
        {review.every_days && (days === null || days >= review.every_days) ? " It is time for one." : ""}
      </p>
      <ol className="mt-3 space-y-2.5">
        {questions.map((question) => (
          <li data-ui="row" key={question.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{question.text}</span>
            <span className="flex gap-1.5">
              {["yes", "no"].map((value) => (
                <button data-ui="button" data-variant="secondary"
                  key={value}
                  type="button"
                  aria-pressed={answers[question.id] === value}
                  onClick={() => setAnswers({ ...answers, [question.id]: value })}
                  className={pill(answers[question.id] === value)}
                >
                  {value === "yes" ? "Yes" : "No"}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ol>
      {(review.decisions ?? []).length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm">The active thing:</span>
          {(review.decisions ?? []).map((value) => (
            <button data-ui="button" data-variant="secondary" key={value} type="button" aria-pressed={decision === value} onClick={() => setDecision(decision === value ? "" : value)} className={pill(decision === value)}>
              {value}
            </button>
          ))}
        </div>
      )}
      <textarea data-ui="field"
        value={note}
        rows={2}
        maxLength={4000}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Anything the plan should know: what helped, what did not fit your week"
        className="mt-4 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm leading-relaxed focus:border-ink focus:outline-none"
      />
      <div className="mt-1.5 flex items-center gap-3">
        <button data-ui="button" data-variant="primary" type="button" disabled={!complete || state === "busy"} onClick={save} className="rounded-full bg-ink px-4 py-1.5 text-sm font-bold text-bg disabled:opacity-30">
          {state === "busy" ? "Saving" : "Save this check"}
        </button>
        {state === "done" && <span data-ui="notice" data-tone="ok" className="text-xs text-teal-ink">Saved.</span>}
        {state === "failed" && <span data-ui="notice" data-tone="danger" className="text-xs text-coral-ink">Not saved. Try again.</span>}
      </div>
      {review.past.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-ink-muted">Earlier checks</summary>
          <ul className="mt-2 space-y-2">
            {review.past.map((past) => (
              <li data-ui="row" key={past.at} className="rounded-xl bg-surface-2 px-3 py-2">
                <span className="font-bold">{past.at.slice(0, 10)}</span>{" "}
                <span className="text-ink-muted">
                  {questions.map((question) => `${question.id}: ${past.value[question.id] ?? "?"}`).join(", ")}
                  {past.value.decision ? `, ${past.value.decision}` : ""}
                </span>
                {past.note && <p className="mt-1">{past.note}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
