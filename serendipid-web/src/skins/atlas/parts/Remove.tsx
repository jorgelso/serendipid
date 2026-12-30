"use client";

import { useEffect, useState } from "react";

const ARMED_MS = 3000;

/** Deletes a save. The first press asks for a second one. */
export default function Remove({ shortcode, onGone }: { shortcode: string; onGone: () => void }) {
  const [state, setState] = useState<"idle" | "armed" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (state !== "armed") return;
    const timer = setTimeout(() => setState("idle"), ARMED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function press() {
    setError(null);
    if (state === "idle") return setState("armed");
    setState("busy");
    try {
      const res = await fetch(`/api/post/${shortcode}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't delete this post.");
      onGone();
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Couldn't delete this post.");
    }
  }

  return (
    <button type="button" className="atl-word-btn is-quiet" disabled={state === "busy"} onClick={press} aria-live="polite">
      {error ?? (state === "armed" ? "press again to delete" : state === "busy" ? "deleting" : "delete this save")}
    </button>
  );
}
