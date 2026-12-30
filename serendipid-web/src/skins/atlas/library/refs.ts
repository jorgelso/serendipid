// What the Library writes about a reference, which ones a filter lights, and
// why two are tied. No server code.
import type { LibraryQuery } from "@/lib/creative";
import { craftLabel, lookName, ROLE_LABELS, type LookKey } from "@/lib/creativeLabels";
import type { CreativeJobState, CreativeMatch, CreativeRole } from "@/types/domain";
import { sentenceList, wordsMatch } from "../lib/words";

/** A creative post as the contact sheet, the ledger and a project's panel need it. */
export interface Ref {
  id: string;
  /** Place in the order of saving. A small catalogue mark, never a name. */
  n: number;
  /** The head of the post's own title. */
  title: string;
  /** The sentence of the record. */
  line: string;
  user: string;
  /** Null until the post was analysed. */
  role: CreativeRole | null;
  crafts: string[];
  looks: LookKey[];
  techniques: LookKey[];
  /** Marked by the owner. */
  reference: boolean;
  job: CreativeJobState | null;
  error: string | null;
  lang?: string;
  thumb: string | null;
  w: number;
  h: number;
  /** The colours of the picture, most first. */
  palette: string[];
  /** The picture was saved with rounded corners in it. */
  rounded: boolean;
  kind: "video" | "carousel" | "picture";
  slides: number;
}

/** The answer of the search through the records, best first. */
export type Found = { q: string; matches: Map<string, CreativeMatch[]> };

export const roleWord = (role: CreativeRole) => ROLE_LABELS[role].toLowerCase();
export const craftWord = (craft: string) => craftLabel(craft).toLowerCase();

/** The group a post stands in on the sheet: its first craft. */
export const PENDING = "not analysed yet";
export const groupOf = (ref: Ref) => (ref.role === null ? PENDING : craftWord(ref.crafts[0] ?? "other"));

export function jobNote(ref: Ref): string {
  if (ref.role !== null) return "";
  if (ref.job === "failed") return `Could not be analysed: ${ref.error}`;
  if (ref.job === "waiting") return "Waiting to be analysed.";
  return ref.job ? "Being analysed." : "Not analysed yet.";
}

/** Hard-edged bands of a palette, as a CSS background. */
export function bands(colours: string[], direction = "90deg"): string {
  if (!colours.length) return "none";
  const share = 100 / colours.length;
  return `linear-gradient(${direction}, ${colours.map((colour, i) => `${colour} ${i * share}% ${(i + 1) * share}%`).join(", ")})`;
}

const texts = new WeakMap<Ref, string>();
function textOf(ref: Ref): string {
  let text = texts.get(ref);
  if (text === undefined) {
    text = [ref.title, ref.user, ref.line, ...[...ref.looks, ...ref.techniques].map(lookName), ...ref.crafts.map(craftWord), ref.role ? roleWord(ref.role) : ""].join(" ").toLowerCase();
    texts.set(ref, text);
  }
  return text;
}

/** What lights a print. `words` are looked for here in the browser; `found` is
 * the answer to a search of the records, which takes their place. */
export interface Filter extends Omit<LibraryQuery, "q"> {
  words: string;
  found: Found | null;
}

export const isFiltering = (f: Filter) => Boolean(f.role || f.craft || f.looks?.length || f.reference || f.words || f.found);

export function fits(ref: Ref, f: Filter, isMine: (ref: Ref) => boolean, skip?: "role" | "craft" | "reference"): boolean {
  if (skip !== "role" && f.role && ref.role !== f.role) return false;
  if (skip !== "craft" && f.craft && !ref.crafts.includes(f.craft)) return false;
  if (skip !== "reference" && f.reference && !isMine(ref)) return false;
  if (f.looks?.some((look) => !ref.looks.includes(look) && !ref.techniques.includes(look))) return false;
  if (f.found) return f.found.matches.has(ref.id);
  return !f.words || wordsMatch(textOf(ref), f.words);
}

export function libraryHref({ q, craft, role, looks = [], reference }: LibraryQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ q, craft, role })) if (value) params.set(key, value);
  for (const look of looks) params.append("look", look);
  if (reference) params.set("reference", "1");
  const search = params.toString();
  return search ? `/creativity?${search}` : "/creativity";
}

type Look = Pick<Ref, "looks" | "crafts">;
const shared = (a: Look, b: Look, kind: "styles" | "moods") => a.looks.filter((look) => look.startsWith(`${kind}:`) && b.looks.includes(look)).map(lookName);

/** What two references share in their looks, as a number: a style counts double. */
export const lookScore = (a: Look, b: Look) =>
  shared(a, b, "styles").length * 2 + shared(a, b, "moods").length + a.crafts.filter((craft) => b.crafts.includes(craft)).length;

const quoted = (names: string[]) => sentenceList(names.slice(0, 2).map((name) => `“${name}”`));

/** Why two references are tied, in plain words. */
export function whyLook(a: Ref, b: Ref): string {
  if (a.user === b.user) return `same maker, @${a.user}`;
  const styles = shared(a, b, "styles");
  const moods = shared(a, b, "moods");
  const bits: string[] = [];
  if (styles.length) bits.push(`the look ${quoted(styles)}`);
  if (moods.length) bits.push(`the mood ${quoted(moods)}`);
  if (!bits.length) bits.push(`the craft ${sentenceList(a.crafts.filter((craft) => b.crafts.includes(craft)).slice(0, 2).map(craftWord))}`);
  return `shares ${bits.join(" and ")}`;
}

/** The facts about a reference in one breath. */
export function refFacts(ref: Ref): string {
  const kind = ref.kind === "carousel" ? `Carousel of ${ref.slides}` : ref.kind === "picture" ? "Picture" : "Reel";
  const what = ref.role === null ? jobNote(ref) : `${ROLE_LABELS[ref.role]}${ref.crafts.length ? ` in ${sentenceList(ref.crafts.map(craftWord))}` : ""}.`;
  return `${what} ${kind}, by @${ref.user}.`;
}
