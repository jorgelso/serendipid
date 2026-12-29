"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { CreativeWish } from "@/types/domain";

/** The backend takes this many posts for one request for ideas. */
export const MAX_CHOSEN = 8;

const STORAGE_KEY = "serendipid:creative-wish";
const EMPTY: CreativeWish = { posts: [], brief: "", limit: "" };

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function parse(stored: string | null): CreativeWish {
  try {
    const wish = JSON.parse(stored ?? "");
    return Array.isArray(wish.posts) ? { ...EMPTY, ...wish } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function setWish(wish: CreativeWish) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(wish));
  listeners.forEach((listener) => listener());
}

/** The posts chosen for project ideas and what the owner wrote about them. Kept
 * in this browser, so posts can be collected on any page of the section. */
export function useWish() {
  const stored = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(STORAGE_KEY),
    () => null
  );
  const wish = useMemo(() => parse(stored), [stored]);
  const has = (shortcode: string) => wish.posts.some((post) => post.shortcode === shortcode);

  function toggle(shortcode: string) {
    if (has(shortcode)) setWish({ ...wish, posts: wish.posts.filter((post) => post.shortcode !== shortcode) });
    else if (wish.posts.length < MAX_CHOSEN) setWish({ ...wish, posts: [...wish.posts, { shortcode, want: "" }] });
  }

  return { wish, has, toggle, full: wish.posts.length >= MAX_CHOSEN };
}
