// The web styles: complete looks of the app, chosen on /settings and kept in
// a cookie. No server code here, so client components may import it.
// See README.md in this folder.

export const WEB_STYLE_COOKIE = "serendipid_style";

export const WEB_STYLE_IDS = ["catalogue", "screening", "periodical", "atlas", "pulse"] as const;
export type WebStyleId = (typeof WEB_STYLE_IDS)[number];
/** A style with its own skin module. `pulse` is the components as written. */
export type SkinId = Exclude<WebStyleId, "pulse">;

export const DEFAULT_WEB_STYLE: WebStyleId = "pulse";

export interface WebStyleInfo {
  id: WebStyleId;
  name: string;
  /** One sentence for the picker. */
  line: string;
  /** Not every page is drawn in this style yet. The picker says so. */
  unfinished?: true;
}

export const WEB_STYLES: WebStyleInfo[] = [
  {
    id: "atlas",
    name: "Atlas",
    line: "A pin board: prints, thread between the ones that belong together, and a ruler of time.",
  },
  {
    id: "catalogue",
    name: "Catalogue",
    line: "A card catalogue kept by hand: prints, typed labels and a ledger on paper. The room goes dark when a picture is the point.",
    unfinished: true,
  },
  {
    id: "screening",
    name: "Screening Room",
    line: "A dark cinema. One save is lit at a time, and the rest wait along the reel.",
    unfinished: true,
  },
  {
    id: "periodical",
    name: "Periodical",
    line: "A magazine made from your saves, with a cover story and departments.",
    unfinished: true,
  },
  {
    id: "pulse",
    name: "Bright Pulse",
    line: "The look the app started with: rounded cards in coral, teal and lavender.",
  },
];

export function isWebStyle(value: unknown): value is WebStyleId {
  return typeof value === "string" && (WEB_STYLE_IDS as readonly string[]).includes(value);
}

export function parseWebStyle(value: unknown): WebStyleId {
  return isWebStyle(value) ? value : DEFAULT_WEB_STYLE;
}
