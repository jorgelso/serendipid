"use client";

import { useState } from "react";
import type { FeedbackBody } from "@/types/personal";
import { sendFeedback } from "./FeedbackChoice";

/** An answer to a question, or a note for the next research session. An
 * answer stays in the box and can be changed; a note is sent and the box emptied. */
export default function TextFeedback({
  section,
  kind,
  target = "",
  initial = "",
  placeholder,
  button = "Save",
  rows = 2,
  choices = [],
}: {
  section: FeedbackBody["section"];
  kind: "answer" | "note";
  target?: string;
  initial?: string;
  placeholder?: string;
  button?: string;
  rows?: number;
  /** Quick answers: pressing one puts it in the box, to be saved or added to. */
  choices?: string[];
}) {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const changed = text.trim() !== saved.trim() && text.trim() !== "";

  async function save() {
    setState("busy");
    const ok = await sendFeedback({ section, kind, target, note: text.trim() });
    if (!ok) return setState("failed");
    setState("done");
    if (kind === "note") {
      setText("");
      setSaved("");
    } else {
      setSaved(text);
    }
  }

  return (
    <div>
      {choices.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {choices.map((choice) => (
            <button data-ui="button" data-variant="secondary"
              key={choice}
              type="button"
              aria-pressed={text.trim() === choice}
              onClick={() => {
                setText(choice);
                setState("idle");
              }}
              className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                text.trim() === choice ? "border-ink bg-ink text-bg" : "border-line text-ink-muted hover:border-ink hover:text-ink"
              }`}
            >
              {choice}
            </button>
          ))}
        </div>
      )}
      <textarea data-ui="field"
        value={text}
        rows={rows}
        maxLength={6000}
        placeholder={placeholder}
        onChange={(event) => {
          setText(event.target.value);
          setState("idle");
        }}
        className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm leading-relaxed focus:border-ink focus:outline-none"
      />
      <div className="mt-1.5 flex items-center gap-3">
        <button data-ui="button" data-variant="primary"
          type="button"
          disabled={!changed || state === "busy"}
          onClick={save}
          className="rounded-full bg-ink px-4 py-1.5 text-sm font-bold text-bg disabled:opacity-30"
        >
          {state === "busy" ? "Saving" : button}
        </button>
        {state === "done" && <span data-ui="notice" data-tone="ok" className="text-xs text-teal-ink">Saved. The next session will read it.</span>}
        {state === "failed" && <span data-ui="notice" data-tone="danger" className="text-xs text-coral-ink">Not saved. Try again.</span>}
      </div>
    </div>
  );
}
