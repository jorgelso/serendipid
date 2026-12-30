"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useCreativeAction } from "@/lib/useCreativeAction";
import { MAX_CHOSEN, useWish } from "@/lib/useWish";

// The marks of the Creativity section as words in a line of actions. They do
// what ReferenceButton, ChooseButton and AddToLibraryButton do.

export function Reference({ shortcode, initial }: { shortcode: string; initial: boolean }) {
  const router = useRouter();
  const [marked, setMarked] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    const next = !marked;
    setMarked(next);
    setBusy(true);
    setFailed(false);
    const res = await fetch(`/api/creative/posts/${encodeURIComponent(shortcode)}/reference`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference: next }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return router.refresh();
    setMarked(!next);
    setFailed(true);
  }

  return (
    <>
      <button type="button" className="atl-word-btn" aria-pressed={marked} disabled={busy} title={marked ? "Marked as a reference. Take the mark off" : undefined} onClick={toggle}>
        {marked ? "my reference" : "mark as a reference"}
      </button>
      {failed && <Failed>That was not saved. Try again.</Failed>}
    </>
  );
}

export function Choose({ shortcode }: { shortcode: string }) {
  const { has, toggle, full } = useWish();
  const chosen = has(shortcode);
  const blocked = full && !chosen;
  return (
    <button type="button" className="atl-word-btn" aria-pressed={chosen} disabled={blocked} title={blocked ? `${MAX_CHOSEN} posts at most` : chosen ? "Chosen for an idea. Take it out" : undefined} onClick={() => toggle(shortcode)}>
      {chosen ? "chosen for an idea" : "use for an idea"}
    </button>
  );
}

export function AddToLibrary({ shortcode }: { shortcode: string }) {
  const { run, busy, error } = useCreativeAction();
  return (
    <>
      <button type="button" className="atl-word-btn" disabled={busy} onClick={() => run(`/api/creative/posts/${encodeURIComponent(shortcode)}/scope`, { inScope: true })}>
        add to the creativity library
      </button>
      {error && <Failed>{error}</Failed>}
    </>
  );
}

export function Failed({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="atl-failed">
      {children}
    </p>
  );
}
