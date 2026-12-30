"use client";

import { useEffect, useState } from "react";
import type { ClientPost } from "@/types/domain";
import MasonryGrid from "./MasonryGrid";
import PostCard from "./PostCard";

const PAGE_SIZE = 10;

type Choice = "scan" | "reject" | "ignore";

interface EloquenceCandidatePickerProps {
  // Every candidate, in backend order. Only the visible page's cards are
  // fetched. The parent remounts this component (key) for a new list.
  shortcodes: string[];
  disabled: boolean;
  // One scoring job at a time: rejecting still works while it runs.
  scanDisabled: boolean;
  onScan: (shortcodes: string[]) => Promise<boolean>;
}

const primaryButton =
  "rounded-full px-4 py-2 text-sm font-bold hover:opacity-85 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed";
const linkButton = "text-xs font-bold text-ink-muted underline hover:text-coral-ink disabled:opacity-50";

// The admin panel's candidate cards. Each card is marked Scan, Not
// eloquent or Ignore (neither); nothing is sent until one of the buttons in the bar is
// pressed, so a misclick can be undone. Handled cards leave the grid and the
// next candidates move up.
export default function EloquenceCandidatePicker({
  shortcodes,
  disabled,
  scanDisabled,
  onScan,
}: EloquenceCandidatePickerProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  // null = requested, but not in the web app's cached export.
  const [posts, setPosts] = useState<Record<string, ClientPost | null>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState<Choice | null>(null);
  const [markError, setMarkError] = useState<string | null>(null);

  const remaining = shortcodes.filter((s) => !handled.has(s) && posts[s] !== null);
  const visible = remaining.slice(0, visibleCount);
  const missingKey = visible.filter((s) => posts[s] === undefined).join(",");
  const unavailable = shortcodes.filter((s) => posts[s] === null).length;

  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    fetch(`/api/posts?shortcodes=${encodeURIComponent(missingKey)}`)
      .then(async (res) => {
        const data: { posts?: ClientPost[]; error?: string } = await res.json();
        if (!res.ok || !data.posts) throw new Error(data.error ?? "Couldn't load these reels.");
        if (cancelled) return;
        const found = new Map(data.posts.map((p) => [p.shortcode, p]));
        setLoadError(null);
        setPosts((prev) => {
          const next = { ...prev };
          for (const s of missingKey.split(",")) next[s] = found.get(s) ?? null;
          return next;
        });
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't load these reels.");
      });
    return () => {
      cancelled = true;
    };
  }, [missingKey, attempt]);

  const chosen = (choice: Choice) => visible.filter((s) => choices[s] === choice);
  const toScan = chosen("scan");
  const toReject = chosen("reject");
  const toIgnore = chosen("ignore");
  const locked = disabled || submitting !== null;

  function toggle(shortcode: string, choice: Choice) {
    setChoices((prev) => {
      const next = { ...prev };
      if (next[shortcode] === choice) delete next[shortcode];
      else next[shortcode] = choice;
      return next;
    });
  }

  // Bulk marking only fills in undecided cards.
  function markRest(choice: Choice) {
    setChoices((prev) => {
      const next = { ...prev };
      for (const s of visible) if (posts[s] && !next[s]) next[s] = choice;
      return next;
    });
  }

  function finish(done: string[]) {
    setHandled((prev) => new Set([...prev, ...done]));
  }

  async function scan() {
    setSubmitting("scan");
    if (await onScan(toScan)) finish(toScan);
    setSubmitting(null);
  }

  // Reject and Ignore: a mark by hand, no model call.
  async function mark(choice: "reject" | "ignore", targets: string[]) {
    setSubmitting(choice);
    setMarkError(null);
    try {
      const res = await fetch(choice === "reject" ? "/api/eloquence-override" : "/api/eloquence-ignore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcodes: targets }),
      });
      const data: { not_found?: string[]; error?: string } = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't update these reels.");
      const failed = new Set(data.not_found ?? []);
      finish(targets.filter((s) => !failed.has(s)));
      if (failed.size > 0) setMarkError(`${failed.size} reel(s) couldn't be updated.`);
    } catch (err) {
      setMarkError(err instanceof Error ? err.message : "Couldn't update these reels.");
    } finally {
      setSubmitting(null);
    }
  }

  const choiceButton = (shortcode: string, choice: Choice, label: string, activeClass: string) => {
    const active = choices[shortcode] === choice;
    return (
      <button data-ui="button" data-variant={choice === "reject" ? "danger" : "secondary"}
        type="button"
        aria-pressed={active}
        disabled={locked}
        onClick={() => toggle(shortcode, choice)}
        className={`flex-auto whitespace-nowrap rounded-full border px-2.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 ${
          active ? activeClass : "border-line text-ink-muted hover:border-ink hover:text-ink"
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="mt-5">
      {remaining.length === 0 ? (
        <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted">No reels left to review.</p>
      ) : (
        <>
          <div data-ui="toolbar" className="sticky top-20 z-10 mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-sm">
            <button data-ui="button" data-variant="primary"
              type="button"
              onClick={scan}
              disabled={locked || scanDisabled || toScan.length === 0}
              className={`${primaryButton} bg-coral text-white`}
            >
              {submitting === "scan" ? "Starting…" : `Scan ${toScan.length}`}
            </button>
            <button data-ui="button" data-variant="danger"
              type="button"
              onClick={() => mark("reject", toReject)}
              disabled={locked || toReject.length === 0}
              className={`${primaryButton} bg-ink text-bg`}
            >
              {submitting === "reject" ? "Marking…" : `Mark ${toReject.length} not eloquent`}
            </button>
            <button data-ui="button" data-variant="secondary"
              type="button"
              onClick={() => mark("ignore", toIgnore)}
              disabled={locked || toIgnore.length === 0}
              title="Neither eloquent nor not eloquent: never scored, never offered again"
              className={`${primaryButton} border border-line bg-surface-2 text-ink`}
            >
              {submitting === "ignore" ? "Ignoring…" : `Ignore ${toIgnore.length}`}
            </button>
            <span className="flex flex-wrap items-center gap-3">
              <button data-ui="button" data-variant="quiet" type="button" onClick={() => markRest("scan")} disabled={locked} className={linkButton}>
                Rest: scan
              </button>
              <button data-ui="button" data-variant="quiet" type="button" onClick={() => markRest("reject")} disabled={locked} className={linkButton}>
                Rest: not eloquent
              </button>
              <button data-ui="button" data-variant="quiet" type="button" onClick={() => markRest("ignore")} disabled={locked} className={linkButton}>
                Rest: ignore
              </button>
              <button data-ui="button" data-variant="quiet" type="button" onClick={() => setChoices({})} disabled={locked} className={linkButton}>
                Clear
              </button>
            </span>
            {markError && <p data-ui="notice" data-tone="danger" className="w-full text-xs text-danger">{markError}</p>}
          </div>

          <MasonryGrid>
            {visible.map((shortcode) => {
              const post = posts[shortcode];
              if (!post) {
                return <div data-ui="skeleton" key={shortcode} className="h-72 animate-pulse rounded-3xl border border-line bg-surface-2" />;
              }
              return (
                <PostCard
                  key={shortcode}
                  post={post}
                  footer={
                    <div data-ui="post-actions" className="mt-4 flex gap-1.5">
                      {choiceButton(shortcode, "scan", "Scan", "border-coral bg-coral text-white")}
                      {choiceButton(shortcode, "reject", "Not eloquent", "border-ink bg-ink text-bg")}
                      {choiceButton(shortcode, "ignore", "Ignore", "border-ink-muted bg-surface-2 text-ink")}
                    </div>
                  }
                />
              );
            })}
          </MasonryGrid>

          {remaining.length > visible.length && (
            <div className="mt-6 flex justify-center">
              <button data-ui="button" data-variant="secondary"
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                className="rounded-full border border-line px-5 py-2 text-sm font-bold text-ink-muted hover:border-coral hover:text-coral-ink transition-colors"
              >
                Show more ({remaining.length - visible.length} left)
              </button>
            </div>
          )}
        </>
      )}

      {loadError && (
        <p data-ui="notice" data-tone="danger" className="mt-3 text-sm text-danger">
          {loadError}{" "}
          <button data-ui="button" data-variant="quiet" type="button" onClick={() => setAttempt((n) => n + 1)} className="font-bold underline">
            Retry
          </button>
        </p>
      )}
      {unavailable > 0 && (
        <p data-ui="notice" data-tone="info" className="mt-3 text-xs text-ink-muted">
          {unavailable} candidate(s) aren&rsquo;t in the loaded library yet. Use &ldquo;Rescan library&rdquo;, then
          reload the list.
        </p>
      )}
    </div>
  );
}
