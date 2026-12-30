"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PROJECT_STATUS_LABELS } from "@/lib/creativeLabels";
import { refreshBoards } from "@/lib/useBoards";
import { useCreativeAction } from "@/lib/useCreativeAction";
import type { CreativeProject, CreativeProjectStatus } from "@/types/domain";
import ConfirmDialog from "./ConfirmDialog";

const FIELD = "w-full rounded-xl border border-line bg-surface px-3 py-2";
const BUTTON = "cursor-pointer rounded-full border border-line px-4 py-1.5 font-bold transition-colors hover:bg-surface-2 disabled:cursor-default disabled:opacity-50";

/** What the owner does with a project: its title, state, notes and moodboard. */
export default function ProjectEditor({ project, hasBoard }: { project: CreativeProject; hasBoard: boolean }) {
  const router = useRouter();
  const { run, busy, error } = useCreativeAction();
  const [title, setTitle] = useState(project.title);
  const [notes, setNotes] = useState(project.notes);
  const [deleting, setDeleting] = useState(false);
  const path = `/api/creative/projects/${project.id}`;
  const changed = (title.trim() && title.trim() !== project.title) || notes !== project.notes;

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(path, { title: title.trim() || project.title, notes }, "PATCH");
  }

  async function makeBoard() {
    if (await run(`${path}/board`)) await refreshBoards();
  }

  async function remove() {
    if (await run(path, undefined, "DELETE")) router.push("/creativity/projects");
    else setDeleting(false);
  }

  return (
    <div className="text-sm">
      <div role="group" aria-label="State of the project" className="flex flex-wrap gap-2">
        {(Object.keys(PROJECT_STATUS_LABELS) as CreativeProjectStatus[]).map((status) => (
          <button data-ui="button" data-variant="secondary"
            key={status}
            type="button"
            aria-pressed={project.status === status}
            disabled={busy}
            onClick={() => project.status !== status && run(path, { status }, "PATCH")}
            className={`cursor-pointer rounded-full border px-4 py-1.5 font-bold transition-colors ${
              project.status === status ? "border-ink bg-ink text-bg" : "border-line hover:bg-surface-2"
            }`}
          >
            {status === "idea" ? "Idea" : PROJECT_STATUS_LABELS[status]}
          </button>
        ))}
      </div>

      <form onSubmit={save} className="mt-5">
        <label data-ui="label" className="font-bold">
          Title
          <input data-ui="field" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={`${FIELD} mt-1.5 text-base font-normal`} />
        </label>
        <label data-ui="label" className="mt-4 block font-bold">
          Notes
          <textarea data-ui="field"
            rows={10}
            maxLength={50000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Dates, places, people, what worked"
            className={`${FIELD} mt-1.5 text-base font-normal leading-relaxed sm:text-sm`}
          />
        </label>
        <button data-ui="button" data-variant="primary"
          type="submit"
          disabled={busy || !changed}
          className="mt-1.5 cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:cursor-default disabled:opacity-40"
        >
          {changed ? "Save" : "Saved"}
        </button>
      </form>

      <div className="mt-8 flex flex-wrap gap-2 border-t border-line pt-4">
        {hasBoard ? (
          <Link data-ui="button" data-variant="secondary" href={`/boards/${project.board_id}`} className={BUTTON}>
            Open the moodboard
          </Link>
        ) : (
          <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} disabled={busy} onClick={makeBoard} title="A board with the posts this idea came from">
            Make a moodboard
          </button>
        )}
        <button data-ui="button" data-variant="danger" type="button" className={`${BUTTON} text-danger`} disabled={busy} onClick={() => setDeleting(true)}>
          Delete
        </button>
      </div>
      {error && <p data-ui="notice" data-tone="danger" className="mt-2 text-danger">{error}</p>}
      {deleting && (
        <ConfirmDialog
          title="Delete this project?"
          message="Its notes and what was found out for it are deleted too. A moodboard and the posts stay."
          confirmLabel="Delete"
          danger
          busy={busy}
          onConfirm={remove}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
