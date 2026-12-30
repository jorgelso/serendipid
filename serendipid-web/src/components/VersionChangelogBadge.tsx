"use client";

import { useId, useState } from "react";
import { useChangelog } from "@/lib/useChangelog";
import Modal from "./Modal";

interface VersionChangelogModalProps {
  analysisVersion: number;
  onClose: () => void;
}

// On the shared Modal shell (portal/Escape/scroll-lock/backdrop-click). It
// opens from inside PostModal as well as from a card, which is the stacked
// case Modal's "Escape closes only the topmost" handling exists for.
function VersionChangelogModal({ analysisVersion, onClose }: VersionChangelogModalProps) {
  const changelog = useChangelog();
  const titleId = useId();

  const changes = (changelog?.history ?? []).filter((entry) => entry.version > analysisVersion);

  return (
    <Modal
      onClose={onClose}
      labelledBy={titleId}
      panelClassName="w-full max-w-md max-h-[80vh] overflow-y-auto rounded-3xl bg-surface p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 data-ui="heading" id={titleId} className="font-display font-semibold text-base leading-snug">
          What&rsquo;s changed since this reel was analyzed
        </h3>
        <button
          data-ui="button" data-variant="icon"
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 -mt-2 -mr-2 rounded-full w-8 h-8 flex items-center justify-center hover:bg-surface-2 text-lg"
        >
          <span data-ui="glyph" data-glyph="close" aria-hidden="true">×</span>
        </button>
      </div>

      {changes.length === 0 ? (
        <p data-ui="notice" data-tone="info" className="mt-3 text-sm text-ink-muted">Loading…</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {changes.map((entry) => (
            <li data-ui="panel" key={entry.version} className="rounded-2xl bg-surface-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display font-semibold text-sm">{entry.title}</span>
                <span className="shrink-0 text-[11px] text-ink-muted">
                  v{entry.version}
                  {entry.released_at ? ` · ${entry.released_at}` : ""}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{entry.description}</p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function VersionChangelogBadge({ analysisVersion }: { analysisVersion: number }) {
  const [open, setOpen] = useState(false);
  const changelog = useChangelog();

  if (!changelog) return null;

  return (
    <>
      <button
        data-ui="button" data-variant="icon"
        type="button"
        onClick={() => setOpen(true)}
        title="See what changed since this reel was analyzed"
        aria-label="See what changed since this reel was analyzed"
        className="shrink-0 w-5 h-5 rounded-full bg-surface-2 text-ink-muted text-[11px] font-bold flex items-center justify-center hover:bg-line transition-colors"
      >
        <span data-ui="glyph" data-glyph="help" aria-hidden="true">?</span>
      </button>
      {open && (
        <VersionChangelogModal analysisVersion={analysisVersion} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
