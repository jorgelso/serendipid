"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { BulkReanalyzeResponse, VisionFailedPost, VisionFailedResponse } from "@/types/domain";

// Posts the backend saved with analyses.visual_failed = 1: the vision step
// failed for at least one of their video/image files, so instead of retrying
// the whole reel it was saved without a (complete) visual analysis. This
// panel lists them and lets the vision step be redone through the rescan
// pipeline (POST /reanalyze/bulk), which works from the already-downloaded
// media — no Instagram re-download — and clears the flag when it succeeds.
//
// One post is rescanned synchronously by the backend (the request returns
// when it is done); several are handed to a background run, so those rows
// stay listed until a later Refresh shows them cleared.

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString();
}

const buttonClass =
  "rounded-full border border-line px-4 py-2 text-xs font-bold text-ink-muted hover:border-coral hover:text-coral-ink transition-colors disabled:opacity-50";
const headCell = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-ink-muted";

export default function VisionFailed() {
  const [posts, setPosts] = useState<VisionFailedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Shortcode being rescanned, "all" for the bulk action, or null.
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchPosts = useCallback(async (): Promise<VisionFailedPost[]> => {
    const res = await fetch("/api/vision-failed");
    const data: VisionFailedResponse & { error?: string } = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Could not load the list.");
    return data.data ?? [];
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPosts(await fetchPosts());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the list.");
    } finally {
      setLoading(false);
    }
  }, [fetchPosts]);

  useEffect(() => {
    let cancelled = false;
    fetchPosts()
      .then((data) => {
        if (!cancelled) setPosts(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the list.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchPosts]);

  async function rescan(shortcodes: string[], key: string) {
    setBusy(key);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/reanalyze/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shortcodes }),
      });
      const data: BulkReanalyzeResponse & { error?: string } = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Rescan failed.");

      const remaining = await fetchPosts();
      setPosts(remaining);
      const stillFlagged = new Set(remaining.map((p) => p.shortcode));

      if (data.queued.length > 0) {
        setNotice(
          `${data.queued.length} post(s) are being rescanned in the background — refresh in a few minutes.`
        );
      } else if (data.errors.length > 0) {
        setError(data.errors[0].error);
      } else if (shortcodes.some((s) => stillFlagged.has(s))) {
        setNotice("The vision step failed again, so the post is still listed.");
      } else {
        setNotice("Visual analysis redone.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rescan failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div data-ui="panel" className="mb-8 rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 data-ui="heading" className="text-sm font-bold text-ink-muted">
            Vision failed{posts.length > 0 ? ` (${posts.length})` : ""}
          </h2>
          <p className="mt-1 max-w-xl text-xs text-ink-muted">
            Posts saved without a complete visual analysis because the vision step failed. Re-running
            it uses the media already downloaded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {posts.length > 1 && (
            <button
              data-ui="button" data-variant="secondary"
              onClick={() => rescan(posts.map((p) => p.shortcode), "all")}
              disabled={busy !== null}
              className={buttonClass}
            >
              {busy === "all" ? "Starting…" : `Re-run all ${posts.length}`}
            </button>
          )}
          <button data-ui="button" data-variant="secondary" onClick={load} disabled={loading || busy !== null} className={buttonClass}>
            {loading ? "Loading…" : <><span data-ui="glyph" data-glyph="refresh" aria-hidden="true">↻</span> Refresh</>}
          </button>
        </div>
      </div>

      {error && (
        <p data-ui="notice" data-tone="danger" className="mt-3 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-coral-ink">
          {error}
        </p>
      )}
      {notice && <p data-ui="notice" data-tone="info" className="mt-3 text-xs font-bold text-teal-ink">{notice}</p>}

      {!loading && !error && posts.length === 0 && (
        <p data-ui="notice" data-tone="empty" className="mt-4 text-sm text-ink-muted">No post is missing its visual analysis.</p>
      )}

      {posts.length > 0 && (
        <div data-ui="table-frame" className="mt-4 overflow-x-auto rounded-xl border border-line">
          <table data-ui="table" className="w-full min-w-[640px] border-collapse text-sm">
            <thead className="bg-surface-2">
              <tr className="border-b border-line">
                <th className={headCell}>Post</th>
                <th className={headCell}>Author</th>
                <th className={headCell}>Analyzed</th>
                <th className={headCell}>Original</th>
                <th className={headCell}></th>
              </tr>
            </thead>
            <tbody>
              {posts.map((post) => (
                <tr data-ui="row" key={post.shortcode} className="border-b border-line last:border-0">
                  <td className="px-3 py-2.5">
                    <Link href={`/post/${post.shortcode}`} className="font-bold text-ink hover:text-coral-ink">
                      {post.title || post.shortcode}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-ink-muted">{post.username ? `@${post.username}` : "—"}</td>
                  <td className="px-3 py-2.5 text-ink-muted">{formatWhen(post.analyzed_at)}</td>
                  <td className="px-3 py-2.5">
                    <a
                      href={post.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-ink-muted underline hover:text-coral-ink"
                    >
                      open
                    </a>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      data-ui="button" data-variant="secondary"
                      onClick={() => rescan([post.shortcode], post.shortcode)}
                      disabled={busy !== null}
                      className={buttonClass}
                    >
                      {busy === post.shortcode ? "Re-running… (can take a minute)" : "Re-run vision"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
