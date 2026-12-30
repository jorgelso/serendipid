"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { StyleUpload, UploadKind, UploadResult } from "@/types/personal";

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
// Phone photos are often far larger than a reader needs. Past this, the long side is brought down.
const MAX_SIDE = 2400;
const MAX_BYTES = 8 * 1024 * 1024;

interface Chosen {
  key: string;
  file: File;
  preview: string;
}

/** A browser can show formats the backend refuses (HEIC on Apple devices),
 * and phone photos are large: such a picture is redrawn as a JPEG first. */
async function prepare(file: File): Promise<File> {
  if (ACCEPTED.includes(file.type) && file.size <= MAX_BYTES) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("unreadable");
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

/** Add pictures of clothes: looks the owner likes, or things they own. They
 * go to the research workspace, where the next session reads them. */
export default function StyleUploader({ kind }: { kind: UploadKind }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [note, setNote] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);

  const add = useCallback((files: Iterable<File>) => {
    const pictures = [...files].filter((file) => file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name));
    if (pictures.length === 0) return;
    setMessages([]);
    setChosen((before) => [
      ...before,
      ...pictures.map((file) => ({ key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`, file, preview: URL.createObjectURL(file) })),
    ]);
  }, []);

  // A screenshot can be pasted anywhere on the page.
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null;
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0 || target?.tagName === "TEXTAREA") return;
      event.preventDefault();
      add(files);
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [add]);

  function remove(key: string) {
    setChosen((before) => {
      const gone = before.find((item) => item.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return before.filter((item) => item.key !== key);
    });
  }

  async function upload() {
    setBusy(true);
    const said: string[] = [];
    let stored = 0;
    const left: Chosen[] = [];
    // One picture per request: one that fails does not lose the others.
    for (const item of chosen) {
      let outcome: UploadResult | null = null;
      try {
        const form = new FormData();
        form.append("files", await prepare(item.file));
        form.append("kind", kind);
        form.append("note", note);
        form.append("source", source);
        const res = await fetch("/api/personal/uploads", { method: "POST", body: form });
        const body = await res.json().catch(() => null);
        outcome = res.ok ? (body?.results?.[0] ?? null) : { name: item.file.name, error: body?.error ?? "The upload failed." };
      } catch {
        outcome = { name: item.file.name, error: "This browser cannot read that picture. Take a screenshot of it and add the screenshot." };
      }
      if (outcome && !outcome.error) {
        stored += outcome.duplicate ? 0 : 1;
        if (outcome.duplicate) said.push(`${item.file.name}: already here.`);
        URL.revokeObjectURL(item.preview);
      } else {
        said.push(`${item.file.name}: ${outcome?.error ?? "The upload failed."}`);
        left.push(item);
      }
    }
    if (stored > 0) said.unshift(`${stored} ${stored === 1 ? "picture" : "pictures"} added.`);
    setChosen(left);
    setMessages(said);
    setBusy(false);
    if (left.length === 0) {
      setNote("");
      setSource("");
    }
    router.refresh();
  }

  return (
    <div data-ui="panel" className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div data-ui="dropzone" data-active={over ? "true" : undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          add(event.dataTransfer.files);
        }}
        className={`rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${over ? "border-ink bg-surface-2" : "border-line"}`}
      >
        <p className="text-sm">
          Drop pictures here, paste a screenshot, or{" "}
          <button data-ui="button" data-variant="quiet" type="button" onClick={() => input.current?.click()} className="font-bold text-coral-ink underline">
            choose files
          </button>
          .
        </p>
        <p className="mt-1 text-xs text-ink-muted">JPEG, PNG or WebP. Several at once is fine.</p>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/*,.heic,.heif"
          className="hidden"
          onChange={(event) => {
            add(event.target.files ?? []);
            event.target.value = "";
          }}
        />
      </div>

      {chosen.length > 0 && (
        <>
          <ul data-ui="grid" className="mt-4 flex flex-wrap gap-2">
            {chosen.map((item) => (
              <li data-ui="tile" key={item.key} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img data-ui="thumb" src={item.preview} alt={item.file.name} className="h-28 w-20 rounded-lg object-cover ring-1 ring-line" />
                <button data-ui="button" data-variant="danger"
                  type="button"
                  disabled={busy}
                  onClick={() => remove(item.key)}
                  aria-label={`Remove ${item.file.name}`}
                  className="absolute -right-1.5 -top-1.5 h-6 w-6 rounded-full bg-ink text-xs font-bold text-bg"
                >
                  <span data-ui="glyph" data-glyph="close" aria-hidden="true">x</span>
                </button>
              </li>
            ))}
          </ul>
          <label data-ui="label" className="mt-4 block text-sm font-bold">
            {kind === "reference" ? "What do you like about it?" : "What is it, and how often do you wear it?"}
            <textarea data-ui="field"
              value={note}
              rows={2}
              maxLength={4000}
              onChange={(event) => setNote(event.target.value)}
              placeholder={
                kind === "reference"
                  ? "The trousers, the colours together, the whole mood. One line helps a lot; it can be left empty."
                  : "Grey wool trousers, worn weekly, a little short."
              }
              className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm font-normal leading-relaxed focus:border-ink focus:outline-none"
            />
          </label>
          {kind === "reference" && (
            <label data-ui="label" className="mt-3 block text-sm font-bold">
              Where is it from? <span className="font-normal text-ink-muted">Optional</span>
              <input data-ui="field"
                value={source}
                maxLength={1000}
                onChange={(event) => setSource(event.target.value)}
                placeholder="An account, a film, a shop, a link"
                className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-sm font-normal focus:border-ink focus:outline-none"
              />
            </label>
          )}
          <button data-ui="button" data-variant="primary" type="button" disabled={busy} onClick={upload} className="mt-4 rounded-full bg-ink px-5 py-2 text-sm font-bold text-bg disabled:opacity-40">
            {busy ? "Adding" : `Add ${chosen.length} ${chosen.length === 1 ? "picture" : "pictures"}`}
          </button>
        </>
      )}
      {messages.length > 0 && (
        <ul data-ui="notice" data-tone="info" className="mt-3 space-y-0.5 text-sm text-ink-muted">
          {messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One stored picture: its note can be changed, and it can be removed. */
export function UploadCard({ upload }: { upload: StyleUpload }) {
  const router = useRouter();
  const [note, setNote] = useState(upload.note);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function call(method: "PATCH" | "DELETE", body?: unknown) {
    setBusy(true);
    setFailed(false);
    const res = await fetch(`/api/personal/uploads/${upload.id}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setFailed(true);
    setEditing(false);
    setConfirming(false);
    router.refresh();
  }

  return (
    <li data-ui="tile" className="break-inside-avoid overflow-hidden rounded-2xl border border-line bg-surface">
      <a data-ui="thumb" href={`/api/personal/uploads/${upload.id}/file`} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/personal/uploads/${upload.id}/file`}
          alt={upload.note || upload.original_name || "Uploaded picture"}
          loading="lazy"
          width={upload.width ?? undefined}
          height={upload.height ?? undefined}
          className="h-auto w-full"
        />
      </a>
      <div className="space-y-2 px-3 py-3 text-sm">
        {editing ? (
          <>
            <textarea data-ui="field"
              value={note}
              rows={3}
              maxLength={4000}
              onChange={(event) => setNote(event.target.value)}
              className="w-full rounded-xl border border-line bg-bg px-2.5 py-1.5 text-sm focus:border-ink focus:outline-none"
            />
            <div className="flex gap-2">
              <button data-ui="button" data-variant="primary" type="button" disabled={busy} onClick={() => call("PATCH", { note })} className="rounded-full bg-ink px-3 py-1 text-xs font-bold text-bg">
                Save
              </button>
              <button data-ui="button" data-variant="quiet"
                type="button"
                onClick={() => {
                  setNote(upload.note);
                  setEditing(false);
                }}
                className="text-xs font-bold text-ink-muted"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <p className={upload.note ? "" : "text-ink-muted"}>{upload.note || "No note."}</p>
        )}
        {upload.source && <p className="break-words text-xs text-ink-muted">From: {upload.source}</p>}
        {upload.analysed_at ? (
          <div data-ui="notice" data-tone="ok" className="rounded-xl bg-teal-soft px-2.5 py-2 text-xs text-teal-ink">
            <span className="font-bold">Read on {upload.analysed_at.slice(0, 10)}.</span> {upload.analysis}
          </div>
        ) : (
          <p className="text-xs text-ink-muted">Not read yet. The next research session will look at it.</p>
        )}
        <div className="flex items-center gap-3 text-xs font-bold text-ink-muted">
          <span className="font-normal">{upload.uploaded_at.slice(0, 10)}</span>
          {!editing && (
            <button data-ui="button" data-variant="quiet" type="button" onClick={() => setEditing(true)} className="hover:text-ink">
              {upload.note ? "Change note" : "Add a note"}
            </button>
          )}
          {confirming ? (
            <button data-ui="button" data-variant="danger" type="button" disabled={busy} onClick={() => call("DELETE")} className="text-coral-ink">
              Really remove
            </button>
          ) : (
            <button data-ui="button" data-variant="danger" type="button" onClick={() => setConfirming(true)} className="hover:text-ink">
              Remove
            </button>
          )}
          {failed && <span data-ui="notice" data-tone="danger" className="font-normal text-coral-ink">That did not work.</span>}
        </div>
      </div>
    </li>
  );
}
