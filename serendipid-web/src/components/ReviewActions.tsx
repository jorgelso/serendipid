"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useChangelog } from "@/lib/useChangelog";

interface ReviewActionsProps {
  shortcode: string;
  analysisVersion: number;
  // "cheap" is only valid for posts stamped exactly version 7 — the one
  // version whose gap to current is purely the importance-scoring rubric
  // fix (see backend POST /reanalyze/bulk). Every other caller omits this
  // and gets the existing full-reanalysis behavior unchanged.
  rescanMode?: "full" | "cheap";
}

type State = "idle" | "reanalyzing" | "marking" | "done" | "error";

export default function ReviewActions({
  shortcode,
  analysisVersion,
  rescanMode = "full",
}: ReviewActionsProps) {
  const router = useRouter();
  const changelog = useChangelog();
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const versionsBehind =
    changelog?.current_version != null ? changelog.current_version - analysisVersion : null;
  const bannerText =
    versionsBehind != null && versionsBehind > 0
      ? `Analyzed ${versionsBehind} version${versionsBehind === 1 ? "" : "s"} behind the current pipeline`
      : "Categorized under the old system";

  async function post(path: string, body: unknown, fallbackError: string) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? fallbackError);
    return data;
  }

  async function handleReanalyze() {
    setState("reanalyzing");
    setMessage(null);
    try {
      // Both modes now go through the same non-destructive rescan pipeline
      // (POST /reanalyze/bulk — see backend/CLAUDE.md's "Rescan pipeline"
      // section) rather than "full" hitting the old POST /analyze
      // {force:true} path, which used to hard-delete the row before
      // re-downloading. A single-shortcode call is always handled
      // synchronously by the backend, so this still returns promptly.
      const data = await post(
        "/api/reanalyze/bulk",
        { shortcodes: [shortcode] },
        rescanMode === "cheap" ? "Fix failed." : "Re-analysis failed."
      );
      if (data.errors?.length) {
        throw new Error(data.errors[0]?.error ?? (rescanMode === "cheap" ? "Fix failed." : "Re-analysis failed."));
      }
      setState("done");
      setMessage(rescanMode === "cheap" ? "Fixed — refresh to see the update." : "Re-analyzed — refresh to see the update.");
    } catch (err) {
      setState("error");
      setMessage(err instanceof Error ? err.message : "Re-analysis failed.");
    }
  }

  async function handleMarkReviewed() {
    setState("marking");
    setMessage(null);
    try {
      await post("/api/mark-reviewed", { shortcode }, "Couldn't mark this reviewed.");
      setState("done");
      setMessage("Marked reviewed.");
    } catch (err) {
      setState("error");
      setMessage(err instanceof Error ? err.message : "Couldn't mark this reviewed.");
    }
  }

  if (state === "done") {
    return (
      <div data-ui="notice" data-tone="ok" className="mt-3 rounded-xl bg-yellow-soft px-3 py-2 text-xs font-bold text-yellow-ink flex items-center justify-between gap-2">
        <span>{message}</span>
        <button data-ui="button" data-variant="quiet" onClick={() => router.refresh()} className="underline shrink-0">
          Refresh
        </button>
      </div>
    );
  }

  const busy = state === "reanalyzing" || state === "marking";

  return (
    <div data-ui="post-actions" className="mt-3 rounded-xl bg-yellow-soft px-3 py-2.5">
      <p className="text-xs font-bold text-yellow-ink mb-2">{bannerText}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button data-ui="button" data-variant="primary"
          onClick={handleReanalyze}
          disabled={busy}
          className="rounded-full bg-yellow-ink text-bg text-[11px] font-bold px-3 py-1.5 disabled:opacity-50"
        >
          {state === "reanalyzing"
            ? rescanMode === "cheap"
              ? "Fixing…"
              : "Re-analyzing… (can take a few minutes)"
            : rescanMode === "cheap"
              ? "Fix importance score"
              : "Re-run analysis"}
        </button>
        <button data-ui="button" data-variant="secondary"
          onClick={handleMarkReviewed}
          disabled={busy}
          className="rounded-full border border-yellow-ink text-yellow-ink text-[11px] font-bold px-3 py-1.5 disabled:opacity-50"
        >
          {state === "marking" ? "Marking…" : "Keep as is"}
        </button>
      </div>
      {state === "error" && <p data-ui="notice" data-tone="danger" className="mt-2 text-xs text-danger">{message}</p>}
    </div>
  );
}
