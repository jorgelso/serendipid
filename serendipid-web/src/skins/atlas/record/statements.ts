// A record as one numbered list: what each statement says, how it is known and
// where in the media it was found. No server code.
import { lookKey, looksHref } from "@/lib/creativeLabels";
import type { CreativeBasis, CreativeLookKind, CreativePlace, CreativePost, CreativeStatementKind } from "@/types/domain";

export interface Statement {
  n: number;
  /** What the backend stores it as: both are sent back to mark it as wrong. */
  kind: CreativeStatementKind;
  text: string;
  basis: CreativeBasis;
  /** Seconds, or slide numbers from 1. */
  at: number[];
  quote: string;
  /** What was measured, in words. */
  measure: string;
  /** The small word above it, its name in bold, and what it says. */
  word?: string;
  name?: string;
  says: string;
  /** What most people would do instead. */
  plain?: string;
  /** Where its name leads. */
  href?: string;
  links?: { text: string; href: string }[];
  /** Saved posts that teach it, by their titles. */
  taught?: { id: string; title: string }[];
}

export interface StatementSection {
  id: string;
  name: string;
  list: Statement[];
}

export const BASIS_WORDS: Record<CreativeBasis, string> = {
  seen: "seen",
  said: "said",
  read: "read on screen",
  measured: "measured",
  inferred: "a reading",
  known: "general knowledge",
};
export const BASES = Object.keys(BASIS_WORDS) as CreativeBasis[];

const MEASURES: Record<string, string> = {
  "look.palette": "the measured palette",
  "look_all.palette": "the measured palette",
  "look.dark_share_L_below_15": "the share of dark pixels",
  "shots.starts_s": "the shot times",
  shots: "the measured cuts",
  look: "the measured colour and light",
  look_all: "the measured colour and light",
  camera: "the measured camera movement",
  sound: "the measured sound",
  duration_s: "the measured length",
  sizes: "the frame sizes",
};
const measureWords = (measure?: string) => (measure ? (MEASURES[measure] ?? MEASURES[measure.split(".")[0]] ?? "a measurement") : "");

const LOOKS: [CreativeLookKind, "mood" | "style" | "theme"][] = [
  ["moods", "mood"],
  ["styles", "style"],
  ["themes", "theme"],
];

type Known = { basis: CreativeBasis; where?: CreativePlace };
type Said = Omit<Statement, "n" | "basis" | "at" | "quote" | "measure">;

/** What a place in the media is counted in. A single picture has no places. */
export type Places = "seconds" | "slides" | "none";

export function readRecord({ record, techniques = [] }: CreativePost, places: Places, titles: Record<string, string>): StatementSection[] {
  if (!record) return [];
  let n = 0;
  const section = <T extends Known>(id: string, name: string, list: T[], say: (entry: T, i: number) => Said): StatementSection => ({
    id,
    name,
    list: list.map((entry, i) => ({
      ...say(entry, i),
      n: ++n,
      basis: entry.basis,
      at: (places === "seconds" ? entry.where?.t : places === "slides" ? entry.where?.slide : null) ?? [],
      quote: entry.where?.quote ?? "",
      measure: measureWords(entry.where?.measure),
    })),
  });

  const looks = LOOKS.flatMap(([key, kind]) => (record.look_and_feel?.[key] ?? []).map((entry) => ({ ...entry, key, kind })));
  const { steps, needs } = record.how_to_make;
  return [
    section("claims", "what is in it", record.claims, (x) => ({ kind: "claim", text: x.claim, word: x.aspect, says: x.claim })),
    section("techniques", "how it is done", record.techniques, (x) => {
      const text = `${x.name}: ${x.evidence}`;
      const shared = techniques.find((technique) => technique.text === text);
      return {
        kind: "technique",
        text,
        name: x.name,
        says: x.evidence,
        links: !shared
          ? [{ text: "find more like this", href: `/creativity?q=${encodeURIComponent(x.name)}` }]
          : shared.posts > 1
            ? [{ text: `${shared.name}: all ${shared.posts} posts`, href: looksHref(lookKey("techniques", shared.name)) }]
            : undefined,
        taught: shared?.teachers.filter((id) => titles[id]).map((id) => ({ id, title: titles[id] })),
      };
    }),
    section("steps", "to make one like it", steps, (x, i) => ({ kind: "step", text: x.step, word: `step ${i + 1}`, says: x.step })),
    section("needs", "what it takes", needs, (x) => ({ kind: "need", text: x.item, says: x.item })),
    section("look", "look and feel", looks, (x) => ({ kind: x.kind, text: `${x.name}: ${x.shown_by}`, word: x.kind, name: x.name, says: x.shown_by, href: looksHref(lookKey(x.key, x.name)) })),
    section("items", "things it names", record.items, (x) => ({ kind: "item", text: `${x.name}: ${x.what}`, name: x.name, says: x.what })),
    section("offers", "what it could give a project", record.offers, (x) => ({ kind: "offer", text: x.gives, word: x.slot, says: x.gives, plain: x.plain_default })),
  ].filter((it) => it.list.length > 0);
}

/** The key under which the backend keeps a statement marked as wrong. */
export const wrongKey = ({ kind, text }: Pick<Statement, "kind" | "text">) => `${kind}|${text}`;

/** What code counted in the media, and how it is written. What a plain record
 * page calls Measured. */
export function countsOf({ measured }: CreativePost, clock: (seconds: number) => string): [string, string][] {
  if (!measured) return [];
  const look = measured.look ?? measured.look_all;
  const { shots, camera } = measured;
  const moves = Object.entries(camera?.seconds_by_label ?? {});
  const out: [string, string][] = [];
  if (measured.duration_s) out.push(["length", clock(measured.duration_s)]);
  if (measured.count) out.push(["pictures", String(measured.count)]);
  if (shots) {
    out.push(["shots", String(shots.count)]);
    if (shots.count > 1) out.push(["typical shot", `${shots.median_s.toFixed(1)} s, from ${shots.shortest_s.toFixed(1)} to ${shots.longest_s.toFixed(1)}`]);
  }
  // Half of the shots or more gave no reliable tracking: say nothing.
  if (camera && moves.length && camera.shots_weak * 2 < camera.shots_measured) {
    out.push(["camera", moves.slice(0, 3).map(([label, seconds]) => `${label} ${Math.round(seconds)} s`).join(", ")]);
  }
  if (look) {
    out.push(["brightness", `${Math.round(look.lightness_mean)} of 100`]);
    out.push(["colour strength", look.near_monochrome ? "almost none" : `${Math.round(look.saturation_mean)} of 100`]);
    out.push(["colours", look.palette.map((colour) => `${colour.hex.toLowerCase()} ${Math.round(colour.share * 100)}%`).join(", ")]);
  }
  return out;
}
