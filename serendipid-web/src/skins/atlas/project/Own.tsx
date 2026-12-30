"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { refreshBoards } from "@/lib/useBoards";
import { useCreativeAction } from "@/lib/useCreativeAction";
import type { CreativeProject, CreativeProjectStatus } from "@/types/domain";

export const STATES: Record<CreativeProjectStatus, string> = { idea: "idea", doing: "doing", done: "done", dropped: "dropped" };

/** What the owner does with a project: where it stands, its title, his notes,
 * its moodboard. The same routes as ProjectEditor. */
export default function Own({ project, hasBoard }: { project: CreativeProject; hasBoard: boolean }) {
  const router = useRouter();
  const { run, busy, error } = useCreativeAction();
  const [title, setTitle] = useState(project.title);
  const [notes, setNotes] = useState(project.notes);
  const [deleting, setDeleting] = useState(false);
  const id = useId();
  const path = `/api/creative/projects/${project.id}`;
  const newTitle = title.trim() !== "" && title.trim() !== project.title;
  const newNotes = notes !== project.notes;

  function save(event: React.FormEvent) {
    event.preventDefault();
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
    <form className="atl-st-sec" onSubmit={save}>
      <h2 className="atl-st-head">
        <span className="atl-st-name">where it stands</span>
      </h2>
      <div className="atl-proj-field">
        <div
          className="atl-proj-state"
          role="radiogroup"
          aria-label="Where the project stands"
          onKeyDown={(event) => {
            // The arrows only move: a press saves.
            const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            if (!by) return;
            event.preventDefault();
            const all = [...event.currentTarget.querySelectorAll("button")];
            all[(all.indexOf(event.target as HTMLButtonElement) + by + all.length) % all.length].focus();
          }}
        >
          {(Object.keys(STATES) as CreativeProjectStatus[]).map((status) => (
            <button
              key={status}
              type="button"
              role="radio"
              aria-checked={project.status === status}
              tabIndex={project.status === status ? 0 : -1}
              disabled={busy}
              onClick={() => project.status !== status && run(path, { status }, "PATCH")}
            >
              {STATES[status]}
            </button>
          ))}
        </div>
      </div>

      <h2 className="atl-st-head">
        <label className="atl-st-name" htmlFor={`${id}-title`}>
          its title
        </label>
        {newTitle && <span className="atl-st-count">not saved yet</span>}
      </h2>
      <div className="atl-proj-field">
        <input id={`${id}-title`} className="atl-proj-notes atl-proj-titled" type="text" value={title} maxLength={120} autoComplete="off" onChange={(event) => setTitle(event.target.value)} />
      </div>

      <h2 className="atl-st-head">
        <label className="atl-st-name" htmlFor={`${id}-notes`}>
          your notes
        </label>
        <span className="atl-st-count" aria-live="polite">
          {newNotes ? "not saved yet" : notes ? "saved" : ""}
        </span>
      </h2>
      <div className="atl-proj-field">
        <textarea id={`${id}-notes`} className="atl-proj-notes" rows={5} maxLength={50000} value={notes} placeholder="Dates, places, people, what worked" spellCheck onChange={(event) => setNotes(event.target.value)} />
        <div className="atl-proj-acts">
          <button type="submit" className="atl-act" disabled={busy || !(newTitle || newNotes)}>
            {newTitle || newNotes ? "save" : "saved"}
          </button>
          {hasBoard ? (
            <Link className="atl-act atl-act-line" href={`/boards/${project.board_id}`}>
              open the moodboard
            </Link>
          ) : (
            <button type="button" className="atl-act atl-act-line" disabled={busy} onClick={makeBoard} title="A board with the posts this idea came from">
              make a moodboard
            </button>
          )}
          {project.round_id !== null && (
            <Link className="atl-act atl-act-line" href={`/creativity/make/${project.round_id}`}>
              change it, or see the ideas next to it
            </Link>
          )}
          {!deleting && (
            <button type="button" className="atl-word-btn is-quiet" disabled={busy} onClick={() => setDeleting(true)}>
              delete this project
            </button>
          )}
        </div>
        {deleting && (
          <div className="atl-proj-delete" role="group" aria-label="Delete this project?">
            <p className="atl-st-text">Delete this project? Its notes and what was found out for it are deleted too. A moodboard and the posts stay.</p>
            <div className="atl-proj-acts">
              <button type="button" className="atl-act" disabled={busy} onClick={remove}>
                delete it
              </button>
              <button type="button" className="atl-act atl-act-line" autoFocus disabled={busy} onClick={() => setDeleting(false)}>
                keep it
              </button>
            </div>
          </div>
        )}
        {error && (
          <p className="atl-proj-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
