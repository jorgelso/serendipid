"use client";

import { createContext, useContext } from "react";
import type { WebStyleId } from "./styles";

const WebStyleContext = createContext<WebStyleId>("pulse");

export function WebStyleProvider({ style, children }: { style: WebStyleId; children: React.ReactNode }) {
  return <WebStyleContext.Provider value={style}>{children}</WebStyleContext.Provider>;
}

/** The chosen web style, for a client component that has to draw other
 * markup in one of them. Reach for CSS under `[data-style]` first. */
export function useWebStyle(): WebStyleId {
  return useContext(WebStyleContext);
}
