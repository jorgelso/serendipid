"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  FollowerComparison,
  FollowerEntry,
  FollowerRelationship,
  FollowerSnapshot,
  FollowerSnapshotKind,
} from "@/types/domain";

const selectClass =
  "rounded-full border border-line bg-surface px-3 py-1.5 text-sm text-ink focus:outline-none focus:border-coral";

function formatDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

function formatUnix(ts: number | null): string | null {
  if (!ts) return null;
  return new Date(ts * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function snapshotLabel(s: FollowerSnapshot): string {
  return `${formatDay(s.taken_at)} · ${s.count.toLocaleString()} ${s.kind}`;
}

/** Local yyyy-mm-dd of the newest file's last-modified time — when the
 * export was downloaded, which is the best guess at when it was taken. */
function defaultTakenAt(files: File[]): string {
  const newest = Math.max(...files.map((f) => f.lastModified));
  const d = new Date(Number.isFinite(newest) ? newest : Date.now());
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Snapshots arrive newest first; default comparison = previous vs newest.
function defaultPair(snapshots: FollowerSnapshot[], kind: FollowerSnapshotKind) {
  const ofKind = snapshots.filter((s) => s.kind === kind);
  return { newId: ofKind[0]?.id ?? 0, oldId: ofKind[1]?.id ?? 0 };
}

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body.data as T;
}

type Keyed<T> = { key: string; data?: T; error?: string };

export default function FollowersTool({ initialSnapshots }: { initialSnapshots: FollowerSnapshot[] }) {
  const [snapshots, setSnapshots] = useState(initialSnapshots);

  // ── Upload ────────────────────────────────────────────────────────────────
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [takenAt, setTakenAt] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // ── Snapshot comparison ───────────────────────────────────────────────────
  const [kind, setKind] = useState<FollowerSnapshotKind>("followers");
  const [pair, setPair] = useState(() => defaultPair(initialSnapshots, "followers"));
  const [comparison, setComparison] = useState<Keyed<FollowerComparison> | null>(null);

  // ── Followers vs following ────────────────────────────────────────────────
  const [cross, setCross] = useState(() => ({
    followersId: initialSnapshots.find((s) => s.kind === "followers")?.id ?? 0,
    followingId: initialSnapshots.find((s) => s.kind === "following")?.id ?? 0,
  }));
  const [relationship, setRelationship] = useState<Keyed<FollowerRelationship> | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  const ofKind = useMemo(() => snapshots.filter((s) => s.kind === kind), [snapshots, kind]);
  const followerSnaps = useMemo(() => snapshots.filter((s) => s.kind === "followers"), [snapshots]);
  const followingSnaps = useMemo(() => snapshots.filter((s) => s.kind === "following"), [snapshots]);

  const compareKey = pair.oldId && pair.newId && pair.oldId !== pair.newId ? `${pair.oldId}-${pair.newId}` : "";
  const crossKey = cross.followersId && cross.followingId ? `${cross.followersId}-${cross.followingId}` : "";

  useEffect(() => {
    if (!compareKey) return;
    let cancelled = false;
    fetch(`/api/followers/compare?old_id=${pair.oldId}&new_id=${pair.newId}`)
      .then((res) => readJson<FollowerComparison>(res))
      .then((data) => !cancelled && setComparison({ key: compareKey, data }))
      .catch((err: Error) => !cancelled && setComparison({ key: compareKey, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [compareKey, pair.oldId, pair.newId]);

  useEffect(() => {
    if (!crossKey) return;
    let cancelled = false;
    fetch(`/api/followers/relationship?followers_id=${cross.followersId}&following_id=${cross.followingId}`)
      .then((res) => readJson<FollowerRelationship>(res))
      .then((data) => !cancelled && setRelationship({ key: crossKey, data }))
      .catch((err: Error) => !cancelled && setRelationship({ key: crossKey, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [crossKey, cross.followersId, cross.followingId]);

  function applySnapshots(next: FollowerSnapshot[], nextKind = kind) {
    setSnapshots(next);
    setPair(defaultPair(next, nextKind));
    setCross({
      followersId: next.find((s) => s.kind === "followers")?.id ?? 0,
      followingId: next.find((s) => s.kind === "following")?.id ?? 0,
    });
  }

  function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    setFiles(picked);
    setUploadMessage(null);
    if (picked.length) setTakenAt(defaultTakenAt(picked));
  }

  async function handleUpload() {
    if (!files.length) return;
    setUploading(true);
    setUploadMessage(null);
    try {
      const payload = await Promise.all(
        files.map(async (f) => {
          try {
            return { filename: f.name, data: JSON.parse(await f.text()) };
          } catch {
            throw new Error(`${f.name} is not valid JSON.`);
          }
        })
      );
      const created = await readJson<FollowerSnapshot[]>(
        await fetch("/api/followers/snapshots", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files: payload, taken_at: takenAt || undefined }),
        })
      );
      const next = await readJson<FollowerSnapshot[]>(await fetch("/api/followers/snapshots"));
      // Jump straight to the comparison the upload is most likely for.
      const nextKind = created.some((s) => s.kind === "followers") ? "followers" : "following";
      setKind(nextKind);
      applySnapshots(next, nextKind);
      setFiles([]);
      // Without this the input still "holds" the uploaded files, so picking
      // the same file again fires no change event.
      if (fileInputRef.current) fileInputRef.current.value = "";
      setUploadMessage({
        ok: true,
        text: `Saved ${created.map((s) => `${s.count.toLocaleString()} ${s.kind}`).join(" and ")}.`,
      });
    } catch (err) {
      setUploadMessage({ ok: false, text: err instanceof Error ? err.message : "Upload failed." });
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id: number) {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      return;
    }
    setConfirmDelete(null);
    try {
      await readJson(await fetch(`/api/followers/snapshots/${id}`, { method: "DELETE" }));
      applySnapshots(snapshots.filter((s) => s.id !== id));
    } catch (err) {
      setUploadMessage({ ok: false, text: err instanceof Error ? err.message : "Delete failed." });
    }
  }

  function switchKind(next: FollowerSnapshotKind) {
    setKind(next);
    setPair(defaultPair(snapshots, next));
  }

  const comparisonData = comparison?.key === compareKey ? comparison : null;
  const relationshipData = relationship?.key === crossKey ? relationship : null;

  return (
    <div className="space-y-8">
      {/* Upload */}
      <section data-ui="panel" className="rounded-2xl border border-line bg-surface p-5">
        <h2 data-ui="heading" className="mb-3 text-sm font-bold text-ink-muted">Upload an export</h2>
        <label data-ui="dropzone" className="block cursor-pointer rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-ink-muted hover:border-coral hover:text-coral-ink transition-colors">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            multiple
            className="hidden"
            onChange={handleFiles}
          />
          {files.length
            ? files.map((f) => f.name).join(", ")
            : "Choose followers_1.json and/or following.json (select both at once)"}
        </label>
        {files.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label data-ui="label" className="flex items-center gap-2 text-sm text-ink">
              Downloaded on
              <input data-ui="field"
                type="date"
                value={takenAt}
                onChange={(e) => setTakenAt(e.target.value)}
                className={selectClass}
              />
            </label>
            <button data-ui="button" data-variant="primary"
              type="button"
              onClick={handleUpload}
              disabled={uploading}
              className="rounded-full bg-coral px-5 py-2 text-sm font-bold text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {uploading ? "Saving…" : "Save snapshot"}
            </button>
          </div>
        )}
        {uploadMessage && (
          <p data-ui="notice" data-tone={uploadMessage.ok ? "ok" : "danger"}
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              uploadMessage.ok
                ? "border-mint/40 bg-mint-soft text-mint-ink"
                : "border-danger/30 bg-danger-soft text-coral-ink"
            }`}
          >
            {uploadMessage.text}
          </p>
        )}
        <p className="mt-3 text-xs text-ink-muted">
          Instagram → Accounts Center → Your information and permissions → Download your information →
          Followers and following, format JSON. The date defaults to when you downloaded the file.
        </p>
      </section>

      {/* Old vs new */}
      <section data-ui="panel" className="rounded-2xl border border-line bg-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 data-ui="heading" className="text-sm font-bold text-ink-muted">Compare two exports</h2>
          <div data-ui="filters" className="flex rounded-full border border-line p-0.5 text-sm">
            {(["followers", "following"] as const).map((k) => (
              <button data-ui="filter" data-active={kind === k ? "true" : undefined}
                key={k}
                type="button"
                onClick={() => switchKind(k)}
                className={`rounded-full px-3 py-1 font-bold capitalize transition-colors ${
                  kind === k ? "bg-coral text-white" : "text-ink-muted hover:text-coral-ink"
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        {ofKind.length < 2 ? (
          <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted">
            {ofKind.length === 0
              ? `No ${kind} snapshots yet.`
              : `Only one ${kind} snapshot so far. Upload a newer export to compare.`}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm text-ink">
              <label data-ui="label" className="flex items-center gap-2">
                Older
                <select data-ui="field"
                  className={selectClass}
                  value={pair.oldId}
                  onChange={(e) => setPair((p) => ({ ...p, oldId: Number(e.target.value) }))}
                >
                  {ofKind.map((s) => (
                    <option key={s.id} value={s.id}>
                      {snapshotLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <span className="text-ink-muted"><span data-ui="glyph" data-glyph="arrow" aria-hidden="true">→</span></span>
              <label data-ui="label" className="flex items-center gap-2">
                Newer
                <select data-ui="field"
                  className={selectClass}
                  value={pair.newId}
                  onChange={(e) => setPair((p) => ({ ...p, newId: Number(e.target.value) }))}
                >
                  {ofKind.map((s) => (
                    <option key={s.id} value={s.id}>
                      {snapshotLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {pair.oldId === pair.newId ? (
              <p data-ui="notice" data-tone="info" className="mt-4 text-sm text-ink-muted">Pick two different snapshots.</p>
            ) : !comparisonData ? (
              <p data-ui="notice" data-tone="info" className="mt-4 text-sm text-ink-muted">Comparing…</p>
            ) : comparisonData.error ? (
              <ErrorNote text={comparisonData.error} />
            ) : (
              comparisonData.data && <ComparisonResult result={comparisonData.data} />
            )}
          </>
        )}
      </section>

      {/* Followers vs following */}
      <section data-ui="panel" className="rounded-2xl border border-line bg-surface p-5">
        <h2 data-ui="heading" className="mb-4 text-sm font-bold text-ink-muted">Followers vs following</h2>
        {!followerSnaps.length || !followingSnaps.length ? (
          <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted">Needs at least one followers and one following snapshot.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 text-sm text-ink">
              <select data-ui="field"
                className={selectClass}
                value={cross.followersId}
                onChange={(e) => setCross((c) => ({ ...c, followersId: Number(e.target.value) }))}
              >
                {followerSnaps.map((s) => (
                  <option key={s.id} value={s.id}>
                    {snapshotLabel(s)}
                  </option>
                ))}
              </select>
              <span className="text-ink-muted">vs</span>
              <select data-ui="field"
                className={selectClass}
                value={cross.followingId}
                onChange={(e) => setCross((c) => ({ ...c, followingId: Number(e.target.value) }))}
              >
                {followingSnaps.map((s) => (
                  <option key={s.id} value={s.id}>
                    {snapshotLabel(s)}
                  </option>
                ))}
              </select>
            </div>
            {!relationshipData ? (
              <p data-ui="notice" data-tone="info" className="mt-4 text-sm text-ink-muted">Comparing…</p>
            ) : relationshipData.error ? (
              <ErrorNote text={relationshipData.error} />
            ) : (
              relationshipData.data && (
                <>
                  <p data-ui="stat" className="mt-4 text-sm text-ink-muted">
                    {relationshipData.data.mutual_count.toLocaleString()} mutual.
                  </p>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    <PersonList
                      title="Don't follow you back"
                      entries={relationshipData.data.not_following_back}
                      tone="coral"
                      dateLabel="You followed"
                    />
                    <PersonList
                      title="You don't follow back"
                      entries={relationshipData.data.you_dont_follow_back}
                      tone="teal"
                      dateLabel="Followed you"
                    />
                  </div>
                  {relationshipData.data.famous_not_following_back.length > 0 && (
                    <details className="mt-4">
                      <summary data-ui="heading" className="cursor-pointer text-sm text-ink-muted hover:text-coral-ink">
                        Famous accounts that don&apos;t follow back (
                        {relationshipData.data.famous_not_following_back.length}), not counted above
                      </summary>
                      <div className="mt-3">
                        <PersonList
                          title="Famous, don't follow back"
                          entries={relationshipData.data.famous_not_following_back}
                          tone="coral"
                          dateLabel="You followed"
                        />
                      </div>
                    </details>
                  )}
                </>
              )
            )}
          </>
        )}
      </section>

      {/* Snapshots */}
      <section data-ui="section">
        <h2 data-ui="heading" className="mb-3 text-sm font-bold text-ink-muted">Saved snapshots</h2>
        {snapshots.length === 0 ? (
          <p data-ui="notice" data-tone="empty" className="text-sm text-ink-muted">Nothing uploaded yet.</p>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-line bg-surface">
            <table data-ui="table" className="w-full text-sm">
              <tbody>
                {snapshots.map((s) => (
                  <tr data-ui="row" key={s.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 text-ink">{formatDay(s.taken_at)}</td>
                    <td className="px-4 py-2 capitalize text-ink">{s.kind}</td>
                    <td className="px-4 py-2 text-right text-ink-muted">{s.count.toLocaleString()}</td>
                    <td className="hidden px-4 py-2 text-xs text-ink-muted sm:table-cell">
                      {s.source_files.join(", ")}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button data-ui="button" data-variant="danger"
                        type="button"
                        onClick={() => handleDelete(s.id)}
                        onBlur={() => setConfirmDelete((c) => (c === s.id ? null : c))}
                        className={`text-xs font-bold transition-colors ${
                          confirmDelete === s.id ? "text-danger" : "text-ink-muted hover:text-coral-ink"
                        }`}
                      >
                        {confirmDelete === s.id ? "Click again to delete" : "Delete"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function ComparisonResult({ result }: { result: FollowerComparison }) {
  const isFollowers = result.kind === "followers";
  return (
    <>
      <p data-ui="notice" data-tone="info" className="mt-4 text-sm text-ink-muted">
        {result.unchanged_count.toLocaleString()} unchanged between {formatDay(result.old.taken_at)} and{" "}
        {formatDay(result.new.taken_at)}.
        {isFollowers && " Someone who renamed their account shows up as both lost and new."}
      </p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <PersonList
          title={isFollowers ? "Stopped following you" : "You unfollowed"}
          entries={result.removed}
          tone="coral"
          dateLabel={isFollowers ? "Followed you" : "You followed"}
          showYouFollow={isFollowers && result.following_snapshot_id !== null}
        />
        <PersonList
          title={isFollowers ? "New followers" : "You started following"}
          entries={result.added}
          tone="teal"
          dateLabel={isFollowers ? "Followed you" : "You followed"}
        />
      </div>
    </>
  );
}

function PersonList({
  title,
  entries,
  tone,
  dateLabel,
  showYouFollow = false,
}: {
  title: string;
  entries: FollowerEntry[];
  tone: "coral" | "teal";
  dateLabel: string;
  showYouFollow?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [onlyYouFollow, setOnlyYouFollow] = useState(false);
  const q = query.trim().toLowerCase();
  const visible = entries.filter(
    (e) => (!q || e.username.includes(q)) && (!onlyYouFollow || e.you_follow)
  );
  const youFollowCount = showYouFollow ? entries.filter((e) => e.you_follow).length : 0;
  const toneClass = tone === "coral" ? "bg-coral-soft text-coral-ink" : "bg-teal-soft text-teal-ink";

  return (
    <div data-ui="panel" className="rounded-xl border border-line">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h3 data-ui="heading" className="text-sm font-bold text-ink">
          {title} <span data-ui="chip" data-kind="count" className={`ml-1 rounded-full px-2 py-0.5 text-xs ${toneClass}`}>{entries.length}</span>
        </h3>
        {entries.length > 12 && (
          <input data-ui="field"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter"
            className="w-28 rounded-full border border-line bg-surface px-3 py-1 text-xs focus:outline-none focus:border-coral"
          />
        )}
      </div>
      {showYouFollow && youFollowCount > 0 && (
        <label data-ui="label" className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-xs text-ink-muted">
          <input data-ui="check"
            type="checkbox"
            checked={onlyYouFollow}
            onChange={(e) => setOnlyYouFollow(e.target.checked)}
            className="h-3.5 w-3.5 cursor-pointer accent-coral"
          />
          Only the {youFollowCount} you still follow
        </label>
      )}
      {visible.length === 0 ? (
        <p data-ui="notice" data-tone="empty" className="px-3 py-4 text-sm text-ink-muted">{entries.length ? "No matches." : "Nobody."}</p>
      ) : (
        <ul className="max-h-96 overflow-y-auto">
          {visible.map((e) => {
            const date = formatUnix(e.followed_at);
            return (
              <li data-ui="row" key={e.username} className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 last:border-0">
                <a
                  href={e.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="truncate text-sm text-ink hover:text-coral-ink"
                >
                  @{e.username}
                </a>
                <span className="flex shrink-0 items-center gap-2 text-xs text-ink-muted">
                  {showYouFollow && e.you_follow && (
                    <span data-ui="chip" data-kind="status" className="rounded-full bg-yellow-soft px-2 py-0.5 font-bold text-yellow-ink">you follow</span>
                  )}
                  {date && <span title={dateLabel}>{date}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ErrorNote({ text }: { text: string }) {
  return (
    <p data-ui="notice" data-tone="danger" className="mt-4 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-coral-ink">{text}</p>
  );
}
