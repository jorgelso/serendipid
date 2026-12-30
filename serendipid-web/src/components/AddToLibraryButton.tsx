"use client";

import { useCreativeAction } from "@/lib/useCreativeAction";

export default function AddToLibraryButton({ shortcode }: { shortcode: string }) {
  const { run, busy, error } = useCreativeAction();
  return (
    <div className="text-sm">
      <button data-ui="button" data-variant="secondary"
        type="button"
        disabled={busy}
        onClick={() => run(`/api/creative/posts/${encodeURIComponent(shortcode)}/scope`, { inScope: true })}
        className="cursor-pointer rounded-full border border-line px-4 py-1.5 font-bold transition-colors hover:bg-surface-2 disabled:opacity-50"
      >
        Add to the Creativity Library
      </button>
      {error && <span data-ui="notice" data-tone="danger" className="ml-3 text-danger">{error}</span>}
    </div>
  );
}
