"use client";

import { useState } from "react";
import type { ImportanceFields } from "@/types/domain";

const LEVELS = [1, 2, 3, 4, 5];

/** Importance as a ruler of five whose mark can be moved. It saves the owner's
 * own score, and can go back to the model's (as ImportanceEditor does). */
export default function Importance({
  shortcode,
  importance,
  source,
  ai,
  onSaved,
}: {
  shortcode: string;
  importance: number | null;
  source: "ai" | "manual" | null | undefined;
  ai: number | null | undefined;
  onSaved?: (fields: ImportanceFields) => void;
}) {
  const [saved, setSaved] = useState<ImportanceFields | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = saved ? saved.importance : importance;
  const manual = (saved ? saved.importance_source : source) === "manual";
  // Before the backend labels its older scores, the model's is only in `importance`.
  const model = (saved ? saved.ai_importance : ai) ?? (manual ? null : value);

  async function save(next: number | null) {
    if (busy || (next === value && manual)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/update-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcode, importance: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't save the importance.");
      const fields: ImportanceFields = { importance: next ?? model, importance_source: next !== null ? "manual" : model !== null ? "ai" : null, ai_importance: model };
      setSaved(fields);
      onSaved?.(fields);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the importance.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div
        className="atl-imp"
        role="radiogroup"
        aria-label="Importance, 1 to 5"
        aria-busy={busy}
        // The arrows only move between the boxes: a score is saved by pressing one.
        onKeyDown={(event) => {
          const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (!move) return;
          event.preventDefault();
          const boxes = [...event.currentTarget.querySelectorAll("button")];
          boxes[Math.max(0, Math.min(4, boxes.indexOf(event.target as HTMLButtonElement) + move))]?.focus();
        }}
      >
        {LEVELS.map((level) => (
          <button key={level} type="button" role="radio" aria-checked={value === level} aria-label={`Importance ${level} of 5`} tabIndex={value === level || (!value && level === 1) ? 0 : -1} onClick={() => save(level)}>
            <span className="atl-imp-n atl-numeral">{level}</span>
          </button>
        ))}
      </div>
      <span className="atl-note-small" aria-live="polite">
        {error ?? (!value ? "not set" : manual ? "set by you" : "set by a model")}
        {manual && !error && (
          <>
            {", "}
            <button type="button" className="atl-note-back" disabled={busy} onClick={() => save(null)}>
              {model === null ? "remove it" : `go back to the model's ${model}`}
            </button>
          </>
        )}
      </span>
    </>
  );
}
