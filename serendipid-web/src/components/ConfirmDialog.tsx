"use client";

import { useId } from "react";
import Modal from "./Modal";

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// Generic confirm-before-destructive-action dialog, on the shared Modal
// shell. While `busy`, Escape and click-outside are disabled along with the
// buttons, so a submission in flight can't be dismissed from under itself.
export default function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();

  return (
    <Modal
      onClose={onCancel}
      dismissible={!busy}
      labelledBy={titleId}
      panelClassName="w-full max-w-sm rounded-3xl bg-surface p-5"
    >
      <h2 data-ui="heading" id={titleId} className="font-display font-semibold text-lg">{title}</h2>
      {/* pre-line: callers append an error after "\n\n". */}
      <p className="mt-2 text-sm leading-relaxed text-ink-muted whitespace-pre-line">{message}</p>

      <div className="mt-5 flex justify-end gap-2">
        <button data-ui="button" data-variant="secondary"
          onClick={onCancel}
          disabled={busy}
          className="rounded-full border border-line text-ink text-sm font-bold px-4 py-2 disabled:opacity-50"
        >
          {cancelLabel}
        </button>
        <button data-ui="button" data-variant={danger ? "danger" : "primary"}
          onClick={onConfirm}
          disabled={busy}
          className={`rounded-full text-sm font-bold px-4 py-2 text-bg disabled:opacity-50 ${
            danger ? "bg-danger" : "bg-ink"
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
