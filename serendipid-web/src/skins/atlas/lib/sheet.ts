"use client";

import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";

// What this browser remembers for the Atlas.
const listeners = new Set<() => void>();
const PHONE = "(max-width: 760px)";

function subscribe(listener: () => void) {
  const phone = window.matchMedia(PHONE);
  listeners.add(listener);
  phone.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    phone.removeEventListener("change", listener);
  };
}

/** A value kept in this browser. `allowed` guards against an old or wrong one. */
export function useStored<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (value: T) => void] {
  const read = () => {
    try {
      const value = localStorage.getItem(`atlas:${key}`) as T | null;
      return value !== null && allowed.includes(value) ? value : fallback;
    } catch {
      return fallback;
    }
  };
  const value = useSyncExternalStore(subscribe, read, () => fallback);
  const set = useCallback(
    (next: T) => {
      try {
        localStorage.setItem(`atlas:${key}`, next);
      } catch {
        // Private mode: the choice does not last.
      }
      listeners.forEach((listener) => listener());
    },
    [key]
  );
  return [value, set];
}

export const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false);

/** Puts a class on <body> while the component is there and `on` holds. */
export function useBodyClass(name: string, on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    document.body.classList.add(name);
    return () => document.body.classList.remove(name);
  }, [name, on]);
}

/** Whether the ledger is put away. On a phone it starts away and opens over
 * the page; on a wide screen the choice is remembered. */
export function useSheet(): { away: boolean; set: (away: boolean) => void } {
  const phone = usePhone();
  const [onPhone, setOnPhone] = useState(true);
  const [stored, store] = useStored("ledger", "open", ["open", "away"]);
  return {
    away: phone ? onPhone : stored === "away",
    set: (away) => (phone ? setOnPhone(away) : store(away ? "away" : "open")),
  };
}
