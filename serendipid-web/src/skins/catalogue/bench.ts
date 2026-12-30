// How the Library was last looked at, kept in a cookie so that the server can
// draw the picture table dark from the first byte. No server code and no
// "use client": the shell reads it on the server, the Library writes it in the browser.

export const BENCH_COOKIE = "serendipid_cat_bench";

export interface BenchChoice {
  view: "table" | "index";
  /** The size of the prints on the table: small, medium, large. */
  zoom: 1 | 2 | 3;
}

/** "table.2": the view and the size. Anything else is the table at medium. */
export function parseBench(value: string | undefined): BenchChoice {
  const [view, zoom] = (value ?? "").split(".");
  return { view: view === "index" ? "index" : "table", zoom: zoom === "1" ? 1 : zoom === "3" ? 3 : 2 };
}

export const benchCookie = (choice: BenchChoice) => `${BENCH_COOKIE}=${choice.view}.${choice.zoom}; path=/; max-age=31536000; samesite=lax`;
