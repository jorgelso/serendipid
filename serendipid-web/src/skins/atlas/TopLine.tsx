"use client";

import Link from "next/link";
import { createContext, useContext } from "react";
import { createPortal } from "react-dom";

/** Where a page writes into the top line. Empty until the shell is mounted. */
export const TopSlots = createContext<{ trail: HTMLElement | null; steps: HTMLElement | null }>({ trail: null, steps: null });

/** A place in the trail: its name and, unless it is this page, its address. */
export type Place = [name: string, href?: string];

/** The page's own words in the top line: where you are, and on the right its
 * own way on (`steps`). Without `trail` the shell writes one from the address. */
export default function TopLine({ trail, steps }: { trail?: Place[]; steps?: React.ReactNode }) {
  const slots = useContext(TopSlots);
  return (
    <>
      {trail && slots.trail && createPortal(<Trail places={trail} />, slots.trail)}
      {steps && slots.steps && createPortal(steps, slots.steps)}
    </>
  );
}

export function Trail({ places }: { places: Place[] }) {
  return places.map(([name, href], i) =>
    href && i < places.length - 1 ? (
      <Link key={name} href={href}>
        {name}
      </Link>
    ) : (
      <span key={name} aria-current={i === places.length - 1 ? "page" : undefined}>
        {name}
      </span>
    )
  );
}
