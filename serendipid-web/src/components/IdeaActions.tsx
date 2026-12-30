"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCreativeAction } from "@/lib/useCreativeAction";

/** Keep an idea as a project, or have it rewritten. */
export default function IdeaActions({ round, idea, projectId }: { round: number; idea: number; projectId: number | null }) {
  const router = useRouter();
  const { run, busy, error } = useCreativeAction();
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState("");

  async function change(e: React.FormEvent) {
    e.preventDefault();
    const started = await run<{ id: number }>("/api/creative/ideas", { change: { round, idea, text } });
    if (started) router.push(`/creativity/make/${started.id}`);
  }

  return (
    <div className="border-t border-line pt-4 text-sm">
      <div className="flex flex-wrap gap-2">
        {projectId ? (
          <Link data-ui="button" data-variant="secondary" href={`/creativity/projects/${projectId}`} className="rounded-full border border-line px-4 py-1.5 font-bold text-coral-ink">
            Open the project
          </Link>
        ) : (
          <button data-ui="button" data-variant="primary"
            type="button"
            disabled={busy}
            onClick={() => run("/api/creative/projects", { round, idea })}
            className="cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:opacity-50"
          >
            Save as a project
          </button>
        )}
        <button data-ui="button" data-variant="secondary"
          type="button"
          aria-expanded={changing}
          onClick={() => setChanging(!changing)}
          className="cursor-pointer rounded-full border border-line px-4 py-1.5 font-bold transition-colors hover:bg-surface-2"
        >
          Change it
        </button>
      </div>
      {changing && (
        <form onSubmit={change} className="mt-3">
          <label data-ui="label" htmlFor={`change-${idea}`} className="font-bold">
            What should be different?
          </label>
          <textarea data-ui="field"
            id={`change-${idea}`}
            autoFocus
            rows={3}
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Without me in it, and only one evening"
            className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 text-base sm:text-sm"
          />
          <button data-ui="button" data-variant="primary"
            type="submit"
            disabled={busy || !text.trim()}
            className="mt-1.5 cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:cursor-default disabled:opacity-40"
          >
            Rewrite this idea
          </button>
          <p className="mt-1.5 text-xs text-ink-muted">Costs about half of a new round. This version stays here.</p>
        </form>
      )}
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-danger">{error}</p>}
    </div>
  );
}
