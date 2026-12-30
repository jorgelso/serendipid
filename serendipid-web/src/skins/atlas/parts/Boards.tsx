"use client";

import { useState } from "react";
import type { Board } from "@/types/domain";
import { refreshBoards, useBoards } from "@/lib/useBoards";

/** "add to a board" in a line of actions, and under it the boards as words:
 * the ones the save is on are marked. `children` are the other actions of the
 * line. The same routes as AddToBoardMenu. */
export default function Boards({ shortcode, children }: { shortcode: string; children?: React.ReactNode }) {
  const boards = useBoards();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const on = (boards ?? []).filter((board) => board.post_ids.includes(shortcode)).length;

  async function send(url: string, init: RequestInit) {
    const res = await fetch(url, init);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Couldn't update board.");
    return data;
  }

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      await refreshBoards();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update board.");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (url: string, member: boolean) => run(() => send(`${url}/posts/${shortcode}`, { method: member ? "DELETE" : "POST" }));

  function create(event: React.FormEvent) {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted) return;
    run(async () => {
      const made = await send("/api/boards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: wanted }) });
      await send(`/api/boards/${(made.data as Board).id}/posts/${shortcode}`, { method: "POST" });
      setName("");
    });
  }

  return (
    <>
      <div className="atl-keep">
        <button type="button" className="atl-word-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {on ? `on ${on} board${on > 1 ? "s" : ""}` : "add to a board"}
        </button>
        {children}
      </div>
      <div className="atl-boards" hidden={!open}>
        {boards === null && "Loading…"}
        {(boards ?? []).map((board) => (
          <span key={board.id} className="atl-boards-one">
            <button type="button" disabled={busy} aria-pressed={board.post_ids.includes(shortcode)} onClick={() => toggle(`/api/boards/${board.id}`, board.post_ids.includes(shortcode))}>
              {board.name}
            </button>
            {board.subcollections.map((sub) => (
              <button key={sub.id} type="button" className="is-sub" disabled={busy} aria-pressed={sub.post_ids.includes(shortcode)} onClick={() => toggle(`/api/boards/${board.id}/subcollections/${sub.id}`, sub.post_ids.includes(shortcode))}>
                {sub.name}
              </button>
            ))}
          </span>
        ))}
        <form className="atl-find" onSubmit={create}>
          <input type="text" value={name} placeholder="new board" aria-label="Name of a new board" disabled={busy} onChange={(event) => setName(event.target.value)} />
          <button type="submit" disabled={busy || !name.trim()}>
            add
          </button>
        </form>
        {error && (
          <p role="alert" className="atl-note-small">
            {error}
          </p>
        )}
      </div>
    </>
  );
}
