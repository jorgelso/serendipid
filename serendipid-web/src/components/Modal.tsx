"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  onClose: () => void;
  // False blocks Escape and backdrop-click (e.g. while a confirm is
  // submitting); the caller's own buttons still decide what they do.
  dismissible?: boolean;
  // The panel's own look (width, max-height, padding…) — the backdrop,
  // centering and portal are shared, the box is the caller's.
  panelClassName: string;
  // One of these names the dialog for assistive tech.
  ariaLabel?: string;
  labelledBy?: string;
  children: ReactNode;
}

// Shared across every mounted Modal in the tab. `openModals` is in open
// order, so the last entry is the topmost: Escape closes only that one
// instead of every stacked modal at once (each used to listen on its own).
// `scrollLocks` ref-counts the body scroll lock, so closing an inner modal
// doesn't unlock the page under the one still open beneath it.
const openModals: symbol[] = [];
let scrollLocks = 0;
let overflowBeforeLock = "";

function lockScroll() {
  if (scrollLocks === 0) {
    overflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLocks += 1;
}

function unlockScroll() {
  scrollLocks -= 1;
  if (scrollLocks === 0) document.body.style.overflow = overflowBeforeLock;
}

// The one modal shell: backdrop, centered panel, Escape / click-outside to
// close, scroll lock, and focus moved in on open and handed back on close.
//
// Rendered via a portal straight to <body> — PostCard has a hover transform
// (hover:-translate-y-1/rotate), and any ancestor with an active CSS
// transform becomes the containing block for `fixed` descendants. Left as a
// normal child, a modal opened from a card would size/position itself
// against the card instead of the viewport whenever that hover transform
// was active, which is exactly the "sometimes centered, sometimes
// card-sized, laggy while moving the cursor" bug — the containing block was
// flipping back and forth as the hover state toggled mid-animation. A portal
// escapes the card's DOM subtree entirely, so no ancestor transform can ever
// affect it.
export default function Modal({
  onClose,
  dismissible = true,
  panelClassName,
  ariaLabel,
  labelledBy,
  children,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // What had focus before this modal existed, read on first render: by the
  // time effects run, an autoFocus child has already taken focus.
  const [previouslyFocused] = useState(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null
  );
  // Latest props for the long-lived listener below, so it is registered once
  // per open modal (re-registering on every render would reshuffle nothing,
  // but the stack entry must stay put for the modal's whole life).
  const latest = useRef({ onClose, dismissible });
  useEffect(() => {
    latest.current = { onClose, dismissible };
  });

  useEffect(() => {
    const id = Symbol("modal");
    openModals.push(id);
    lockScroll();

    // Leave focus alone if something inside already took it (an autoFocus
    // input); otherwise move it onto the panel so keyboard and screen-reader
    // users land in the dialog instead of on the page behind it.
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    function handleKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (openModals[openModals.length - 1] !== id) return;
      if (latest.current.dismissible) latest.current.onClose();
    }
    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("keydown", handleKey);
      const index = openModals.indexOf(id);
      if (index !== -1) openModals.splice(index, 1);
      unlockScroll();
      // Only once the panel is really gone. React's dev-only StrictMode
      // re-runs this effect on a still-mounted modal, and handing focus back
      // there would pull it out of an autoFocus field for good.
      if (panel && !panel.isConnected && previouslyFocused?.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [previouslyFocused]);

  return createPortal(
    <div data-ui="modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4"
      onClick={() => dismissible && onClose()}
    >
      <div data-ui="modal"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`${panelClassName} outline-none`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
