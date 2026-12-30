"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChangelog } from "@/lib/useChangelog";
import { Failed } from "./Marks";

async function send(path: string, body: unknown, failed: string) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? failed);
  return data;
}

/** One request with what it says while it runs and afterwards. */
function useWork() {
  const [doing, setDoing] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(what: string, work: () => Promise<string>) {
    setDoing(what);
    setError(null);
    try {
      setDone(await work());
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setDoing(null);
    }
  }
  return { doing, done, error, run };
}

function Done({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  return (
    <p className="atl-keep" role="status">
      <span>{children}</span>
      <button type="button" className="atl-word-btn" onClick={() => router.refresh()}>
        load it again
      </button>
    </p>
  );
}

/** For a save that an older version of the analysis read: how far behind it
 * is, what changed since, and what to do. What ReviewActions and
 * VersionChangelogBadge do. */
export default function Version({ shortcode, version }: { shortcode: string; version: number }) {
  const changelog = useChangelog();
  const [open, setOpen] = useState(false);
  const { doing, done, error, run } = useWork();
  const behind = changelog?.current_version != null ? changelog.current_version - version : 0;
  const changes = (changelog?.history ?? []).filter((entry) => entry.version > version);

  const again = () =>
    run("again", async () => {
      const data = await send("/api/reanalyze/bulk", { shortcodes: [shortcode] }, "Re-analysis failed.");
      if (data.errors?.length) throw new Error(data.errors[0]?.error ?? "Re-analysis failed.");
      return "It was analysed again.";
    });
  const keep = () => run("keep", () => send("/api/mark-reviewed", { shortcode }, "Couldn't mark this reviewed.").then(() => "It stays as it is."));

  return (
    <>
      <p className="atl-post-facts">{behind > 0 ? `Analysed ${behind} version${behind === 1 ? "" : "s"} behind the current one.` : "Filed under the old categories."}</p>
      {done ? (
        <Done>{done}</Done>
      ) : (
        <div className="atl-keep">
          <button type="button" className="atl-word-btn" disabled={doing !== null} onClick={again}>
            {doing === "again" ? "analysing, this can take minutes" : "analyse it again"}
          </button>
          <button type="button" className="atl-word-btn" disabled={doing !== null} onClick={keep}>
            keep it as it is
          </button>
          {changes.length > 0 && (
            <button type="button" className="atl-word-btn is-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
              what changed since
            </button>
          )}
        </div>
      )}
      {error && <Failed>{error}</Failed>}
      {open && (
        <ol className="atl-changes">
          {changes.map((entry) => (
            <li key={entry.version}>
              <span className="atl-note-small">
                version {entry.version}
                {entry.released_at && `, ${entry.released_at}`}
              </span>
              <b>{entry.title}</b> {entry.description}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** In the place of the controls when no video is stored: gets it again, which
 * analyses the save again too (as ReanalyzeButton does). */
export function FetchVideo({ url }: { url: string }) {
  const { doing, done, error, run } = useWork();
  if (done) return <Done>{done}</Done>;
  return (
    <>
      <div className="atl-transport">
        <button type="button" className="atl-t-play" disabled={doing !== null} onClick={() => run("fetch", () => send("/api/reanalyze", { url }, "Re-analysis failed.").then(() => "The video was fetched."))}>
          {doing ? "fetching" : "fetch the video"}
        </button>
        <span className="atl-t-time">{doing ? "this can take minutes" : "not stored"}</span>
      </div>
      {error && <Failed>{error}</Failed>}
    </>
  );
}
