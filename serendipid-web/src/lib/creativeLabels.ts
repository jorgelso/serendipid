// Words and links for the Creativity section. No server code: client
// components import this file too (the data loading is in creative.ts).
import type { CreativeBasis, CreativeLookKind, CreativePlace, CreativeProjectStatus, CreativeRole } from "@/types/domain";

export const ROLE_LABELS: Record<CreativeRole, string> = {
  work: "Work",
  process: "Process",
  tutorial: "Tutorial",
  tool_or_resource: "Tool",
  theory: "Theory",
  other: "Other",
};

const CRAFT_LABELS: Record<string, string> = {
  filmmaking: "Film",
  film_theory: "Film theory",
  color_grading: "Color grading",
  vfx_3d: "3D and effects",
  drawing_painting: "Drawing and painting",
  journaling_print_paper: "Journals and paper",
  writing_poetry: "Writing",
  music_making: "Music making",
};

export function craftLabel(craft: string): string {
  return CRAFT_LABELS[craft] ?? capitalized(craft).replaceAll("_", " ");
}

export const BASIS_LABELS: Record<CreativeBasis, string> = {
  seen: "Seen",
  read: "On screen",
  said: "Said",
  measured: "Measured",
  inferred: "A reading",
  known: "General knowledge",
};

export const LOOK_LABELS: Record<CreativeLookKind, string> = { styles: "Style", moods: "Mood", themes: "Theme" };

/** One mood, style, theme or technique as the Library filters by it, e.g. "styles:analog film". */
export type LookKey = `${CreativeLookKind | "techniques"}:${string}`;

export const lookKey = (kind: CreativeLookKind | "techniques", name: string): LookKey => `${kind}:${name}`;
export const lookName = (key: LookKey) => key.slice(key.indexOf(":") + 1);
export const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function parseLooks(value: string | string[] | undefined): LookKey[] {
  return [value ?? []].flat().filter((v): v is LookKey => {
    const kind = v.slice(0, v.indexOf(":"));
    return kind in LOOK_LABELS || kind === "techniques";
  });
}

export function looksHref(...keys: LookKey[]): string {
  return `/creativity?${new URLSearchParams(keys.map((key) => ["look", key]))}`;
}

/** What a line of an idea settles. */
export const SLOT_LABELS: Record<string, string> = { why: "Why", form: "Form", matter: "Material", sound: "Sound", how: "How" };

export const PROJECT_STATUS_LABELS: Record<CreativeProjectStatus, string> = {
  doing: "Doing",
  idea: "Ideas",
  done: "Done",
  dropped: "Dropped",
};

/** 72.4 -> "1:12" */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Costs under a dollar need the cents that matter: $0.04, but $0.0004 as "under $0.01". */
export function usd(amount: number): string {
  if (amount > 0 && amount < 0.01) return "under $0.01";
  return `$${amount.toFixed(2)}`;
}

/** The link to a post's page, at the first moment or slide a statement names. */
export function creativeHref(shortcode: string, place?: CreativePlace): string {
  const base = `/creativity/${encodeURIComponent(shortcode)}`;
  if (place?.t?.length) return `${base}?t=${place.t[0]}`;
  if (place?.slide?.length) return `${base}?slide=${place.slide[0]}`;
  return base;
}

export function parseRole(value: unknown): CreativeRole | undefined {
  return typeof value === "string" && value in ROLE_LABELS ? (value as CreativeRole) : undefined;
}
