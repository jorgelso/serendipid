"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import EloquenceCandidatePicker from "./EloquenceCandidatePicker";
import type { EloquenceCandidatesResponse, EloquenceScoringJob } from "@/types/domain";

// Admin-panel front end for scripts/score_eloquence.py. Deliberately a
// two-step flow rather than one "score" button: the candidates are listed
// first (GET /api/eloquence-scoring/candidates) and shown as cards
// (EloquenceCandidatePicker), and the user picks which ones to spend LLM
// calls on and which to mark not eloquent, or ignore, without scoring.
// The cards stay folded away until asked for.
//
// Progress is polled from the backend's in-memory job (see api.py's
// _eloquence_score_job) rather than streamed. In ANALYSIS_MODE=batch the
// job completes as soon as the OpenAI Batch jobs are submitted; the
// verdicts then land via "Check batches", which is why that case gets its
// own hint below.
const POLL_INTERVAL_MS = 3000;

async function fetchCandidates(force: boolean): Promise<EloquenceCandidatesResponse> {
  const res = await fetch(`/api/eloquence-scoring/candidates?force=${force}`);
  const data: EloquenceCandidatesResponse & { error?: string } = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Could not load candidates.");
  // Backend and web app are deployed separately.
  if (!Array.isArray(data.shortcodes)) {
    throw new Error("The backend doesn't list candidates yet. Update and restart it.");
  }
  return data;
}

function progressLabel(job: EloquenceScoringJob): string {
  if (job.analysis_mode === "batch") {
    return job.status === "running"
      ? `Submitting ${job.total} post(s) as batch jobs…`
      : `Submitted ${job.submitted} post(s) across ${job.batch_jobs} batch job(s).`;
  }
  return `${job.processed} / ${job.total} scored · ${job.eloquent} eloquent · ${job.not_eloquent} not eloquent` +
    (job.failed > 0 ? ` · ${job.failed} failed` : "");
}

export default function EloquenceScoring() {
  const router = useRouter();
  const [force, setForce] = useState(false);
  const [candidates, setCandidates] = useState<EloquenceCandidatesResponse | null>(null);
  const [candidatesError, setCandidatesError] = useState<string | null>(null);
  // Starts true: the mount effect below fetches the first count.
  const [candidatesLoading, setCandidatesLoading] = useState(true);

  const [listVersion, setListVersion] = useState(0);
  const [cardsOpen, setCardsOpen] = useState(false);
  // Once opened, the cards stay mounted while folded so choices aren't lost.
  const [cardsMounted, setCardsMounted] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [job, setJob] = useState<EloquenceScoringJob | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const logRef = useRef<HTMLPreElement>(null);

  function stopPolling() {
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  async function loadCandidates(f: boolean) {
    setCandidatesLoading(true);
    setCandidatesError(null);
    try {
      setCandidates(await fetchCandidates(f));
      setListVersion((v) => v + 1);
    } catch (err) {
      setCandidatesError(err instanceof Error ? err.message : "Could not load candidates.");
    } finally {
      setCandidatesLoading(false);
    }
  }

  // On mount: count candidates and recover a job that's still running (or
  // just finished) from before a page reload — the backend keeps the last
  // job in memory, so the readout survives navigating away and back.
  useEffect(() => {
    let cancelled = false;
    fetchCandidates(false)
      .then((data) => {
        if (!cancelled) setCandidates(data);
      })
      .catch((err) => {
        if (!cancelled) setCandidatesError(err instanceof Error ? err.message : "Could not load candidates.");
      })
      .finally(() => {
        if (!cancelled) setCandidatesLoading(false);
      });
    fetch("/api/eloquence-scoring/status")
      .then(async (res) => {
        const data: { data?: EloquenceScoringJob | null } = await res.json();
        if (!cancelled && data.data) setJob(data.data);
      })
      .catch(() => {
        // Non-critical — the card still works for starting a new run.
      });
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, []);

  useEffect(() => {
    if (!job || job.status !== "running") {
      stopPolling();
      return;
    }
    if (pollRef.current !== null) return;
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch("/api/eloquence-scoring/status");
        const data: { data?: EloquenceScoringJob | null } = await res.json();
        if (data.data) {
          setJob(data.data);
          if (data.data.status !== "running") {
            stopPolling();
            // The candidate list is not reloaded here: scanned cards have
            // already left it, and a reload would drop choices made while
            // the job ran. "Reload list" does it on demand. Refresh so the
            // /eloquent feed's server-rendered data isn't stale.
            router.refresh();
          }
        }
      } catch {
        // Transient poll failure — keep trying on the next tick.
      }
    }, POLL_INTERVAL_MS);
    return stopPolling;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id, job?.status]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [job?.log_tail]);

  async function handleForceChange(next: boolean) {
    setForce(next);
    await loadCandidates(next);
  }

  // Resolves to whether the job started, so the picker knows to drop the cards.
  async function start(shortcodes: string[]): Promise<boolean> {
    setStarting(true);
    setStartError(null);
    try {
      const res = await fetch("/api/eloquence-scoring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcodes, force }),
      });
      const data: { data?: EloquenceScoringJob; error?: string } = await res.json();
      if (!res.ok || !data.data) throw new Error(data.error ?? "Could not start scoring.");
      setJob(data.data);
      return true;
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Could not start scoring.");
      return false;
    } finally {
      setStarting(false);
    }
  }

  const running = job?.status === "running";
  const busy = starting || running || candidatesLoading;
  const progressPct =
    job && job.total > 0 ? Math.min(100, Math.round((job.processed / job.total) * 100)) : 0;

  return (
    <div data-ui="panel" className="mb-8 rounded-2xl border border-line bg-surface p-5">
      <h2 data-ui="heading" className="mb-1 text-sm font-bold text-ink-muted">Eloquence scoring</h2>
      <p className="text-ink-muted text-sm">
        Judge transcripts for oratory eloquence so they show up on the Eloquent page. Same criteria as
        <code className="mx-1 rounded bg-line/40 px-1 py-0.5 text-xs">scripts/score_eloquence.py</code>:
        transcript over {candidates?.length_threshold ?? 800} characters, not already scored, and a low
        filler-word ratio.
      </p>

      <div data-ui="panel" className="mt-4 rounded-xl border border-line px-4 py-3">
        {candidatesLoading && !candidates ? (
          <p data-ui="notice" data-tone="info" className="text-sm text-ink-muted">Counting candidates…</p>
        ) : candidatesError ? (
          <p data-ui="notice" data-tone="danger" className="text-sm text-danger">{candidatesError}</p>
        ) : candidates ? (
          <>
            <p data-ui="stat" className="text-sm text-ink">
              <span className="font-display text-2xl font-semibold">{candidates.shortcodes.length}</span>{" "}
              reel{candidates.shortcodes.length === 1 ? "" : "s"} to review
              <button data-ui="button" data-variant="quiet"
                type="button"
                onClick={() => loadCandidates(force)}
                disabled={busy}
                className="ml-3 text-xs font-bold text-ink-muted underline hover:text-coral-ink disabled:opacity-50"
              >
                {candidatesLoading ? "Reloading…" : "Reload list"}
              </button>
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              {candidates.total_over_threshold} over the length threshold
              {force ? "" : " and unscored"}
              {candidates.skipped_prefilter > 0 && <> · {candidates.skipped_prefilter} dropped by the filler-ratio pre-filter</>}
              {candidates.skipped_pending > 0 && <> · {candidates.skipped_pending} already in a pending batch</>}
              {candidates.candidate_count > candidates.shortcodes.length && (
                <> · {candidates.candidate_count - candidates.shortcodes.length} not shown (hidden, sensitive or being scored)</>
              )}
              {" · "}mode: {candidates.analysis_mode}
            </p>
          </>
        ) : null}
      </div>

      <label data-ui="label" className="mt-4 flex items-start gap-2 text-sm text-ink">
        <input data-ui="check"
          type="checkbox"
          checked={force}
          disabled={busy}
          onChange={(e) => handleForceChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 cursor-pointer accent-coral"
        />
        <span>
          Include posts that already have a verdict (re-score them) — for after a rubric change. Off by
          default so re-runs don&rsquo;t re-spend LLM calls on posts already judged.
        </span>
      </label>

      {candidates && candidates.shortcodes.length > 0 && (
        <button data-ui="button" data-variant="secondary"
          type="button"
          aria-expanded={cardsOpen}
          aria-controls="eloquence-candidates"
          onClick={() => {
            setCardsOpen((v) => !v);
            setCardsMounted(true);
          }}
          className="mt-4 flex w-full items-center justify-between rounded-xl border border-line px-4 py-3 text-sm font-bold text-ink hover:bg-surface-2 transition-colors cursor-pointer"
        >
          {cardsOpen ? "Hide reels" : "Show reels to review"}
          <span aria-hidden className={`text-xs transition-transform ${cardsOpen ? "rotate-180" : ""}`}>
            <span data-ui="glyph" data-glyph="caret" aria-hidden="true">&#9662;</span>
          </span>
        </button>
      )}
      {candidates && cardsMounted && (
        <div id="eloquence-candidates" hidden={!cardsOpen}>
          <EloquenceCandidatePicker
            // A new list or a different mode starts from a clean slate.
            key={listVersion}
            shortcodes={candidates.shortcodes}
            disabled={candidatesLoading}
            scanDisabled={starting || running}
            onScan={start}
          />
        </div>
      )}

      {startError && (
        <p data-ui="notice" data-tone="danger" className="mt-3 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-coral-ink">
          {startError}
        </p>
      )}

      {job && (
        <div data-ui="panel" className="mt-5 rounded-xl border border-line px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink">{progressLabel(job)}</p>
            <span data-ui="chip" data-kind="status"
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                job.status === "running"
                  ? "bg-coral/15 text-coral-ink"
                  : job.status === "complete"
                    ? "bg-teal/15 text-teal-ink"
                    : "bg-danger-soft text-danger"
              }`}
            >
              {job.status}
            </span>
          </div>

          {job.analysis_mode !== "batch" && (
            <div data-ui="progress" className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full bg-coral transition-[width]" style={{ width: `${progressPct}%` }} />
            </div>
          )}

          {job.analysis_mode === "batch" && job.status === "complete" && (
            <p data-ui="notice" data-tone="info" className="mt-2 text-xs text-ink-muted">
              Verdicts arrive once OpenAI finishes the batch (minutes to 24h) — use &ldquo;Check batches&rdquo;
              above to pick them up.
            </p>
          )}

          {job.error && (
            <p data-ui="notice" data-tone="danger" className="mt-3 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-coral-ink">
              {job.error}
            </p>
          )}

          <pre data-ui="log"
            ref={logRef}
            className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink/95 px-3 py-2 text-xs text-white/90"
          >
            {job.log_tail || "Waiting for output…"}
          </pre>
        </div>
      )}
    </div>
  );
}
