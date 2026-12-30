"use client";

// The lights of the room. Paper is for handling and reading; when a picture is
// the point the lights go down and the same sheets lie on a dark table. A page
// asks for it with useLights(); going to another page puts the lights back up.
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { BenchChoice } from "./bench";

interface Lights {
  down: boolean;
  set: (down: boolean) => void;
}

const LightsContext = createContext<Lights>({ down: false, set: () => {} });

export function useLights(): Lights {
  return useContext(LightsContext);
}

/** The Library's picture table is the one page that opens with the lights down. */
const opensDark = (pathname: string, bench: BenchChoice) => pathname === "/creativity" && bench.view === "table";

export function Room({ bench, children }: { bench: BenchChoice; children: React.ReactNode }) {
  const pathname = usePathname();
  // What a page asked for, and on which page: it does not follow to the next.
  const [asked, setAsked] = useState<{ on: string; down: boolean } | null>(null);
  const down = asked && asked.on === pathname ? asked.down : opensDark(pathname, bench);
  const set = useCallback((next: boolean) => setAsked({ on: pathname, down: next }), [pathname]);
  const lights = useMemo(() => ({ down, set }), [down, set]);
  return (
    <LightsContext value={lights}>
      <div className="cat-room" data-lights={down ? "down" : "up"}>
        {children}
      </div>
    </LightsContext>
  );
}
