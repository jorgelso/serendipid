"use client";

import { useState } from "react";
import type { ClientPost } from "@/types/domain";
import InfiniteFeed from "./InfiniteFeed";
import ConfirmDialog from "./ConfirmDialog";

// The page keys this component on filters + the export's fetch time, so all
// of its state (selection, removed cards) resets together with the feed.
interface EloquentFeedProps {
  initialPosts: ClientPost[];
  total: number;
  pageSize: number;
  params: Record<string, string>;
  // Whether the active filter hides approved posts (reviewed=no) — decides
  // whether an Approve click also shrinks the server-side list.
  hidesApproved: boolean;
}

type ConfirmState = "idle" | "confirming" | "submitting" | "error";
type BulkAction = "reject" | "ignore";

const BULK: Record<BulkAction, { path: string; title: string; label: string; busyLabel: string; effect: string }> = {
  reject: {
    path: "/api/eloquence-override",
    title: "Mark as not eloquent?",
    label: "Mark as not eloquent",
    busyLabel: "Marking…",
    effect: "will be removed from the Eloquent list.",
  },
  ignore: {
    path: "/api/eloquence-ignore",
    title: "Ignore?",
    label: "Ignore",
    busyLabel: "Ignoring…",
    effect: "will count as neither eloquent nor not eloquent, and won't be offered for scoring again.",
  },
};

// Wraps InfiniteFeed with a "Select" toggle + bulk "mark as not eloquent" /
// "ignore" toolbar — the human-correction path for scripts/score_eloquence.py false
// positives (POST /api/eloquence-override -> backend POST /eloquence/override).
// Selection state lives here rather than in InfiniteFeed so it survives
// "Load more" adding fresh posts to that component's own internal state.
export default function EloquentFeed({
  initialPosts,
  total,
  pageSize,
  params,
  hidesApproved,
}: EloquentFeedProps) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<ConfirmState>("idle");
  const [action, setAction] = useState<BulkAction>("reject");
  const [message, setMessage] = useState<string | null>(null);
  // Loaded posts that have left the server-side list, by shortcode (a set,
  // so a card approved under "Unreviewed" and then bulk-rejected counts
  // once). Its size is InfiniteFeed's removedCount, which keeps the next
  // "Load more" offset right. Per-card review (EloquenceReviewButtons via
  // PostCard) hides its own card; bulk-rejected ones are in `bulkHidden`.
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [bulkHidden, setBulkHidden] = useState<Set<string>>(new Set());
  const markRemoved = (shortcodes: Iterable<string>) =>
    setRemoved((prev) => {
      const next = new Set(prev);
      for (const shortcode of shortcodes) next.add(shortcode);
      return next;
    });
  const eloquenceReview = {
    onApproved: (shortcode: string) => {
      if (hidesApproved) markRemoved([shortcode]);
    },
    onRejected: (shortcode: string) => markRemoved([shortcode]),
    onIgnored: (shortcode: string) => markRemoved([shortcode]),
  };

  function toggleSelect(shortcode: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(shortcode)) next.delete(shortcode);
      else next.add(shortcode);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
    setConfirmState("idle");
    setMessage(null);
  }

  function confirm(next: BulkAction) {
    setAction(next);
    setConfirmState("confirming");
  }

  async function handleConfirm() {
    setConfirmState("submitting");
    try {
      const res = await fetch(BULK[action].path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcodes: Array.from(selected) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't update these posts.");
      // Drop the cards in place, like the per-card Reject, instead of
      // router.refresh(): the route invalidated the export, so a refresh
      // would remount the feed (its key includes the fetch time) and throw
      // away every page loaded so far.
      const gone = Array.from(selected);
      setBulkHidden((prev) => new Set([...prev, ...gone]));
      markRemoved(gone);
      stopSelecting();
    } catch (err) {
      setConfirmState("error");
      setMessage(err instanceof Error ? err.message : "Couldn't update these posts.");
    }
  }

  return (
    <div>
      <div data-ui="toolbar" className="mb-4 flex items-center gap-2">
        <button data-ui="button" data-variant="secondary"
          type="button"
          onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
          className="rounded-full border border-line text-ink text-sm font-bold px-4 py-1.5 hover:bg-surface-2 transition-colors cursor-pointer"
        >
          {selecting ? "Cancel" : "Select"}
        </button>

        {selecting && (
          <>
            <button data-ui="button" data-variant="danger"
              type="button"
              onClick={() => confirm("reject")}
              disabled={selected.size === 0}
              className="rounded-full bg-danger text-bg text-sm font-bold px-4 py-1.5 hover:opacity-85 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Mark {selected.size > 0 ? selected.size : ""} as not eloquent
            </button>
            <button data-ui="button" data-variant="secondary"
              type="button"
              onClick={() => confirm("ignore")}
              disabled={selected.size === 0}
              className="rounded-full border border-line text-ink text-sm font-bold px-4 py-1.5 hover:bg-surface-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Ignore {selected.size > 0 ? selected.size : ""}
            </button>
          </>
        )}
      </div>

      <InfiniteFeed
        initialPosts={initialPosts}
        total={total}
        pageSize={pageSize}
        params={params}
        selectable={selecting}
        selectedShortcodes={selected}
        onToggleSelect={toggleSelect}
        eloquenceReview={eloquenceReview}
        removedCount={removed.size}
        hiddenShortcodes={bulkHidden}
      />

      {(confirmState === "confirming" || confirmState === "submitting" || confirmState === "error") && (
        <ConfirmDialog
          title={BULK[action].title}
          message={
            `${selected.size} post${selected.size === 1 ? "" : "s"} ${BULK[action].effect}` +
            (confirmState === "error" && message ? `\n\n${message}` : "")
          }
          confirmLabel={confirmState === "submitting" ? BULK[action].busyLabel : BULK[action].label}
          danger={action === "reject"}
          busy={confirmState === "submitting"}
          onConfirm={handleConfirm}
          onCancel={() => setConfirmState("idle")}
        />
      )}
    </div>
  );
}
