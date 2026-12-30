"use client";

import { useRef } from "react";
import { useBodyClass } from "../lib/sheet";

/** The ledger: a sheet of paper lying on the board. Put away, its edge still
 * shows as a tab. */
export default function Ledger({
  label,
  say,
  away,
  onAway,
  children,
}: {
  label: string;
  say: React.ReactNode;
  away: boolean;
  onAway: (away: boolean) => void;
  children: React.ReactNode;
}) {
  const tab = useRef<HTMLButtonElement>(null);
  const putAway = useRef<HTMLButtonElement>(null);
  useBodyClass("atl-ledger-is-away", away);
  return (
    <>
      <aside className="atl-ledger" id="atl-ledger" aria-label={label} inert={away}>
        <header className="atl-ledger-head">
          <h2 className="atl-ledger-name">ledger</h2>
          <span className="atl-ledger-say">{say}</span>
          <button
            ref={putAway}
            type="button"
            className="atl-ledger-away"
            onClick={() => {
              onAway(true);
              requestAnimationFrame(() => tab.current?.focus());
            }}
          >
            put away
          </button>
        </header>
        {children}
      </aside>
      <button
        ref={tab}
        type="button"
        className="atl-ledger-tab"
        aria-controls="atl-ledger"
        aria-expanded={!away}
        onClick={() => {
          onAway(false);
          requestAnimationFrame(() => putAway.current?.focus());
        }}
      >
        <span>ledger</span>
      </button>
    </>
  );
}
