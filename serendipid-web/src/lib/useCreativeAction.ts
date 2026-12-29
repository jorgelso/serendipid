"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** One request to this app's API at a time, with its error. Gives the answer,
 * or null when it failed. After a success the page's server data is loaded again. */
export function useCreativeAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T = object>(path: string, body?: unknown, method: "POST" | "PATCH" | "DELETE" = "POST"): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(path, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      const answer = await res.json().catch(() => null);
      if (!res.ok || !answer) throw new Error(answer?.error ?? "The request failed.");
      router.refresh();
      return answer;
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request failed.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  return { run, busy, error };
}

/** Loads the page's server data again every few seconds while work is going on.
 * `path` is asked first: when it does not answer nothing happens, so that a short
 * outage cannot replace a page somebody is typing on with an error, and nothing
 * happens either while its answer says `{ working: true }`. */
export function useRefreshWhile(active: boolean, everyMs = 5000, path = "/api/creative/status") {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(async () => {
      const answer = await fetch(path, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
      if (answer && !answer.working) router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, path, router]);
}
