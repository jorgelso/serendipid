// What the Atlas writes about a save, and why two saves are tied. No server code.

/** A save as the board and the ledger need it: far lighter than a ClientPost. */
export interface AtlasPost {
  id: string;
  /** Place in the order of saving: the oldest is 1. */
  n: number;
  title: string;
  user: string;
  tags: string[];
  categories: string[];
  languages: string[];
  saved: string | null;
  posted: string | null;
  importance: number | null;
  importanceSource: "ai" | "manual" | null;
  /** The model's own score, kept while the owner's is in effect. */
  importanceAi: number | null;
  /** The post on the platform it was saved from. */
  url: string;
  thumb: string | null;
  /** Size of the thumbnail. 9 by 16 until it has been measured. */
  w: number;
  h: number;
  /** Mean colour of the thumbnail, "#rrggbb", or null until it has been measured. */
  mean: string | null;
  kind: "video" | "carousel" | "picture";
  /** Pictures in a carousel. */
  slides: number;
}

/** A recommendation with what caused it. */
export interface Pick {
  post: AtlasPost;
  /** "because you rated", or the whole reason when it names no save. */
  verb: string;
  /** What came after the title in the reason ("in a study guide"). */
  after: string;
  /** The title in the reason, whole when the save was found. */
  quoted: string;
  cause: AtlasPost | null;
}

export const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The plate of what was saved before the first month of the ruler, or without a date. */
export const UNDATED = "0000-00";

export const monthName = (key: string) => (key === UNDATED ? "earlier or undated" : `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`);
export const weekday = (date: string) => WEEKDAYS[new Date(`${date.slice(0, 10)}T12:00:00Z`).getUTCDay()] ?? "";
/** "27.12" */
export const shortDate = (date: string | null) => (date ? `${date.slice(8, 10)}.${date.slice(5, 7)}` : "");
/** "27 December 2026" */
export function longDate(date: string | null): string {
  if (!date) return "";
  const month = MONTH_NAMES[Number(date.slice(5, 7)) - 1] ?? "";
  return `${Number(date.slice(8, 10))} ${month.charAt(0).toUpperCase()}${month.slice(1)} ${date.slice(0, 4)}`;
}
export function duration(seconds: number | null | undefined): string {
  if (!seconds && seconds !== 0) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The running number, as a small catalogue mark. Never a name or a reason. */
export const no = (n: number) => String(n).padStart(4, "0");

export function sentenceList(list: string[]): string {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Every word of a query has to be somewhere in the text. */
export const wordsMatch = (text: string, query: string) => query.split(/\s+/).every((word) => text.includes(word));

/** A number in [0,1) that is always the same for a string, for offsets that stay put. */
export function seeded(text: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

// "Head: the long rest". The head is what stands before the first colon, dash
// or bracket when that is of a sensible length; a longer title is cut at a word.
function split(title: string): { head: string; deck: string } {
  const t = title.trim().replace(/^["“]|["”]$/g, "");
  const m = t.match(/^(.{12,72}?)(?:\s*[:–—]\s+|\s+-\s+|\s*\(\s*)(.+)$/);
  if (m) return { head: m[1].trim(), deck: m[2].replace(/\)\s*$/, "").trim() };
  if (t.length <= 84) return { head: t, deck: "" };
  const space = t.lastIndexOf(" ", 60);
  const cut = space > 20 ? space : 60;
  return { head: t.slice(0, cut).trim(), deck: t.slice(cut).trim() };
}

const count = (text: string, mark: RegExp) => (text.match(mark) ?? []).length;

/** A title as a head and a deck, with what the cut left dangling put right. */
export function splitTitle(title: string | null | undefined): { head: string; deck: string } {
  let { head, deck } = split(title || "Untitled reel");
  deck = deck.split(/\s*(?:\u{1F4DD}|SUMMARY:)/u)[0].trim();
  // A bracket left open or shut on one side only.
  if (count(deck, /\)/g) > count(deck, /\(/g)) deck = deck.replace(/\)(:?)\s*/, (_, colon) => (colon ? ": " : " ")).trim();
  const open = deck.lastIndexOf("(");
  if (open >= 0 && deck.indexOf(")", open) < 0) deck = deck.length - open < 30 ? deck.slice(0, open).trim() : deck.slice(0, open) + deck.slice(open + 1);
  deck = deck.replace(/^[:,;]\s*/, "").replace(/\s+,/g, ",").replace(/[\s,;:–-]+$/, "");
  if (/^(null|none|undefined|n\/a)$/i.test(deck)) deck = "";
  if (deck.length > 240) deck = `${deck.slice(0, deck.lastIndexOf(" ", 232))} …`;
  // A quotation mark that lost its partner in the split.
  if (count(head, /"/g) % 2) head = head.replace(/"/g, "");
  if (count(head, /[“”]/g) % 2) head = head.replace(/[“”]/g, "");
  if (count(deck, /"/g) % 2) deck = deck.replace(/"/g, "");
  head = head.trim();
  // A head left hanging on a small word gives that word to the deck.
  for (let k = 0; k < 3; k++) {
    const m = head.match(/^(.{12,})\s(and|or|of|the|a|an|to|in|on|for|with|from|by|at|as|that|your|my|is|are|&|y|de|la|el|que|en)$/i);
    if (!m) break;
    head = m[1];
    deck = `${m[2]} ${deck}`.trim();
  }
  return { head, deck };
}

const LANG_CODES: Record<string, string> = { spanish: "es", italian: "it", german: "de", french: "fr", portuguese: "pt" };
/** For the `lang` attribute, when a title is not in English. */
export const langCode = (languages: string[]): string | undefined => LANG_CODES[languages[0]?.toLowerCase()];

/** The facts about a save in one breath, for a label beside its print. */
export function shortFacts(p: AtlasPost): string {
  const kind = p.kind === "carousel" ? `Carousel of ${p.slides}` : p.kind === "picture" ? "Picture" : "Reel";
  let out = `${kind} by @${p.user}.`;
  if (p.saved) out += ` Saved ${longDate(p.saved)}.`;
  if (p.importance) out += ` Importance ${p.importance} of 5.`;
  if (p.categories.length) out += ` Filed under ${sentenceList(p.categories)}.`;
  return out;
}

/** What the find field looks through. */
export const searchText = (p: { title: string | null; user: string; tags: string[]; categories: string[] }) =>
  `${p.title ?? ""} ${p.user} ${p.tags.join(" ")} ${p.categories.join(" ")}`.toLowerCase();


interface Tied {
  id: string;
  user: string;
  tags: string[];
  categories: string[];
}

/** Why two saves are tied, in plain words. */
export function why(a: Tied, b: Tied): string {
  if (a.user === b.user) return `same maker, @${a.user}`;
  const other = new Set(b.tags.map((tag) => tag.toLowerCase()));
  const tags = a.tags.filter((tag) => other.has(tag.toLowerCase()));
  if (tags.length) return `shares the tag${tags.length > 1 ? "s" : ""} ${sentenceList(tags.slice(0, 3))}${tags.length > 3 ? ` and ${tags.length - 3} more` : ""}`;
  const categories = a.categories.filter((category) => b.categories.includes(category));
  if (categories.length) return `also filed under ${sentenceList(categories.slice(0, 2))}`;
  return "close to it by the archive's own measure";
}

/** What two saves share, as a number: a tag counts double, the maker three. */
function affinity(a: Tied, b: Tied): number {
  let score = 0;
  const other = new Set(b.tags.map((tag) => tag.toLowerCase()));
  for (const tag of a.tags) if (other.has(tag.toLowerCase())) score += 2;
  for (const category of a.categories) if (b.categories.includes(category)) score += 1;
  if (a.user === b.user) score += 3;
  return score;
}

/** The saves of a list that share most with one of them. */
export function neighbours<T extends Tied>(post: Tied, among: T[], n: number): T[] {
  return among
    .map((other) => ({ other, score: affinity(post, other) + seeded(other.id + post.id) * 0.4 }))
    .filter((entry) => entry.score >= 2)
    .sort((x, y) => y.score - x.score)
    .slice(0, n)
    .map((entry) => entry.other);
}
