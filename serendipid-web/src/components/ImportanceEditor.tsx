"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ClientPost, ImportanceFields } from "@/types/domain";
import { ImportanceBadge } from "./Chips";

const LEVELS = [1, 2, 3, 4, 5];
const MENU_WIDTH = 240;

/** The card's star: shows the importance in effect and, on click, lets the
 * user set their own or go back to the model's. The backend keeps the model's
 * score next to the manual one. */
export default function ImportanceEditor({
  post,
  onSaved,
}: {
  post: ClientPost;
  onSaved: (fields: ImportanceFields) => void;
}) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const open = coords !== null;

  const manual = post.importance_source === "manual";
  // Before the backend labels its older scores, the model's is only in `importance`.
  const aiScore = post.ai_importance ?? (manual ? null : post.importance);

  // The menu is fixed to the viewport, so it closes rather than drift away
  // from its card on scroll.
  useEffect(() => {
    if (!open) return;
    const close = () => setCoords(null);
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (open || !rect) return setCoords(null);
    setError(null);
    setCoords({
      top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 190)),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
    });
  }

  async function save(value: number | null) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/update-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcode: post.shortcode, importance: value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't save the importance.");
      onSaved({
        importance: value ?? aiScore,
        importance_source: value !== null ? "manual" : aiScore !== null ? "ai" : null,
        ai_importance: aiScore,
      });
      setCoords(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the importance.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button data-ui="button" data-variant="icon"
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          post.importance == null
            ? "Set importance"
            : `Importance ${post.importance} of 5, ${manual ? "set by you" : "from the model"}. Change it`
        }
        className="pointer-events-auto cursor-pointer rounded-full hover:ring-2 hover:ring-ink/40 transition-shadow"
      >
        <ImportanceBadge importance={post.importance} manual={manual} />
      </button>

      {coords &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setCoords(null)} />
            <div data-ui="menu"
              role="dialog"
              aria-label="Importance"
              className="fixed z-50 rounded-2xl border border-line bg-surface p-3 shadow-xl"
              style={{ ...coords, width: MENU_WIDTH }}
            >
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-ink-muted">Importance</p>
              <div className="flex gap-1.5">
                {LEVELS.map((level) => (
                  <button data-ui="button" data-variant="secondary"
                    key={level}
                    type="button"
                    disabled={saving}
                    aria-pressed={post.importance === level}
                    onClick={() => save(level)}
                    className={`h-9 flex-1 rounded-xl border text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer ${
                      post.importance === level
                        ? "border-ink bg-ink text-bg"
                        : "border-line text-ink-muted hover:border-ink hover:text-ink"
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                {manual ? "Set by you. " : ""}
                {aiScore === null
                  ? "No model has scored this reel."
                  : `Model's score: ${aiScore} (${post.importance_model ?? "model not recorded"}).`}
              </p>
              {manual && (
                <button data-ui="button" data-variant="quiet"
                  type="button"
                  disabled={saving}
                  onClick={() => save(null)}
                  className="mt-2 text-xs font-bold text-coral-ink underline disabled:opacity-50 cursor-pointer"
                >
                  {aiScore === null ? "Remove my score" : "Use the model's score"}
                </button>
              )}
              {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-xs text-danger">{error}</p>}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
