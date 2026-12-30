"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const POLL_MS = 2000;

// "12 new posts not sorted yet" with a button that sorts them. The sort runs
// in the backend; this polls until it ends, then refreshes the page. The page
// keys it on its props, so a refresh starts it over with the new numbers.
export default function ShelfSortNotice({
  unsorted,
  sorting,
  sortError,
}: {
  unsorted: number;
  sorting: boolean;
  sortError: string | null;
}) {
  const router = useRouter();
  const [left, setLeft] = useState(unsorted);
  const [running, setRunning] = useState(sorting);
  const [error, setError] = useState(sortError);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/creative/shelves/sort");
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setLeft(data.unsorted);
        if (data.sorting) return;
        setError(data.sortError);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Lost contact with the backend.");
      }
      setRunning(false);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  async function start() {
    setError(null);
    setRunning(true);
    try {
      const res = await fetch("/api/creative/shelves/sort", { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : "Could not start sorting.");
    }
  }

  if (left === 0 && !running && !error) return null;

  return (
    <div data-ui="notice" data-tone="info" className="mb-6 flex flex-wrap items-center gap-3 text-sm text-ink-muted">
      {left > 0 && (
        <span>
          {left} new post{left === 1 ? "" : "s"} not sorted yet
        </span>
      )}
      {(left > 0 || running) && (
        <button
          data-ui="button" data-variant="secondary"
          type="button"
          onClick={start}
          disabled={running}
          className="rounded-full border border-line text-ink text-sm font-bold px-4 py-1.5 hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
        >
          {running ? "Sorting…" : "Sort now"}
        </button>
      )}
      {error && <span data-ui="notice" data-tone="danger" className="text-danger">Sorting stopped: {error}</span>}
    </div>
  );
}
