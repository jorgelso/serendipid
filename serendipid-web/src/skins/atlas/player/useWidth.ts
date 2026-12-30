"use client";

import { useCallback, useState } from "react";

/** The width of an element, measured again whenever it changes. */
export function useWidth<T extends HTMLElement>(before = 0): [(el: T | null) => void, number] {
  const [width, setWidth] = useState(before);
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}
