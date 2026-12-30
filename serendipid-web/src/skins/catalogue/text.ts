// How the Catalogue words an entry: a title as a head and a deck, one
// stressed word, dates as a date stamp prints them, a post's facts as one
// plain sentence. No server code: client components import this too.
import type { ClientPost } from "@/types/domain";

const PICTOGRAPHS = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;

/** Every quotation mark on a sheet is a curly one, whoever wrote the text. */
export function curl(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/(^|[\s(\[{—–\-\/¿¡])"(?=\S)/g, "$1“")
    .replace(/"/g, "”")
    .replace(/(^|[\s(\[{—–\-\/“])'(?=\S)/g, "$1‘")
    .replace(/'/g, "’");
}

/** A title as it is typed on a card: no pictographs (a typewriter has no key
 * for them), no markdown stars, quotation marks that open and close. */
export function tidy(title: string | null | undefined): string {
  let t = (title ?? "").replace(PICTOGRAPHS, "").replace(/\*\*/g, "").replace(/\s+/g, " ").replace(/\s+([:,.!?])/g, "$1").trim();
  // A quotation mark can be lost at the very start or the very end of a title.
  const first = t.indexOf('"');
  if (first > 0 && !/[\s(\[–—-]/.test(t[first - 1]) && (first === t.length - 1 || /[\s:;,.!?)–—-]/.test(t[first + 1]))) t = `"${t}`;
  if ((t.match(/"/g) ?? []).length % 2 === 1) t += '"';
  let open = true;
  t = t.replace(/"/g, () => {
    const mark = open ? "“" : "”";
    open = !open;
    return mark;
  });
  return curl(t);
}

const balanced = (head: string) => (head.match(/“/g) ?? []).length === (head.match(/”/g) ?? []).length;
const SMALL = "with|for|and|to|in|on|by|from|as|at|or|that|when|while|using|about|through|without|into|after|before|vs\\.?";

export interface Heading {
  head: string;
  deck: string;
}

/** A title split the way a catalogue enters it: a head, and what follows a
 * colon, a dash or a first sentence as the deck. A title is never cut. */
export function heading(title: string | null | undefined): Heading {
  const t = tidy(title);
  if (!t) return { head: "Untitled reel", deck: "" };
  let m = t.match(/^(.{12,90}?)(?:\s*[:–—]\s+|\s+[-|]\s+)(.+)$/);
  if (m && balanced(m[1])) return { head: m[1].trim(), deck: m[2].trim() };
  m = t.match(/^(.{12,90}?[?!]”?|.{24,90}?\.)\s+(\S.+)$/);
  if (m && balanced(m[1])) return { head: m[1].trim(), deck: m[2].trim() };
  m = t.match(/^(.{12,90}?)\s*\(([^()]{8,})\)\s*$/);
  if (m && balanced(m[1])) return { head: m[1].trim(), deck: m[2].trim() };
  if (t.length <= 92) return { head: t, deck: "" };
  // A longer one breaks only after a comma or before a small word, never
  // inside a quotation, and as late as leaves the second line something to say.
  const cuts: [number, number][] = [];
  const re = new RegExp(`,\\s|\\s(?=(?:${SMALL})\\s)`, "gi");
  let x: RegExpExecArray | null;
  while ((x = re.exec(t))) {
    if (x.index < 24 || x.index > 90) continue;
    if (balanced(t.slice(0, x.index))) cuts.push([x.index, x.index + x[0].length]);
  }
  const good = cuts.filter((cut) => t.length - cut[1] >= 18);
  const cut = (good.length ? good : cuts).pop();
  if (cut) return { head: t.slice(0, cut[0]).trim(), deck: t.slice(cut[1]).trim() };
  const end = t.indexOf("”", 30);
  const at = end > -1 && end < 92 ? end + 1 : t.lastIndexOf(" ", 90);
  if (at < 12) return { head: t, deck: "" };
  return { head: t.slice(0, at).trim(), deck: t.slice(at).trim().replace(/^[:–—-]\s*/, "") };
}

const STOP = new Set(
  "about after again against along among because before being between could every first from have into just more most only other over same should some such than that their them then there these they this those through under until very what when where which while with without would your yours".split(
    " "
  )
);

/** One stressed word per large title, for the heavy italic: the longest plain
 * word, never the first. Returns the text before it, the word, and the rest. */
export function stress(head: string): [string, string, string] {
  const words = head.split(/(\s+)/);
  let best = -1;
  let bestLength = 0;
  words.forEach((word, i) => {
    if (i === 0 || /\s/.test(word)) return;
    const plain = word.replace(/^[“"(]+|[”").,;:!?]+$/g, "");
    if (plain.length < 4 || /[\d@./_]/.test(plain) || STOP.has(plain.toLowerCase())) return;
    if (plain.length > bestLength) {
      best = i;
      bestLength = plain.length;
    }
  });
  if (best < 0) return [head, "", ""];
  const m = words[best].match(/^([“"(]*)(.*?)([”").,;:!?]*)$/)!;
  return [words.slice(0, best).join("") + m[1], m[2], m[3] + words.slice(best + 1).join("")];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A category as a class word: a long name is entered by its first part
 * ("psychology & mindset" as Psychology). The names come from the backend's
 * configuration, so nothing here knows any of them. */
export function classWord(category: string): string {
  return cap(category.toLowerCase().split(/\s*(?:&|,)\s*/)[0]).replace(/^Ai /, "AI ").replace(/^Tv /, "TV ");
}

export function className(category: string): string {
  return cap(category).replace(/^Ai /, "AI ").replace(/^Tv /, "TV ");
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Backend dates come with or without a zone; without one they are UTC. */
export function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const text = String(iso).replace(" ", "T");
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) || !text.includes("T") ? text : `${text}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "27 DEC 26", as a date stamp prints it. */
export function stampDate(iso: string | null | undefined): string {
  const date = parseDate(iso);
  if (!date) return "";
  return `${String(date.getUTCDate()).padStart(2, "0")} ${MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).slice(2)}`;
}

/** "27 December 2026" */
export function longDate(iso: string | null | undefined): string {
  const date = parseDate(iso);
  if (!date) return "";
  return `${date.getUTCDate()} ${LONG_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** "2026-12", for grouping by month. */
export function monthKey(iso: string | null | undefined): string {
  const date = parseDate(iso);
  return date ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}` : "";
}

/** "December 2026" from "2026-12". */
export function monthName(key: string): string {
  const [year, month] = key.split("-");
  return month ? `${LONG_MONTHS[Number(month) - 1]} ${year}` : "";
}

export function dayKey(iso: string | null | undefined): string {
  const date = parseDate(iso);
  return date ? date.toISOString().slice(0, 10) : "";
}

const KIND_WORDS: Record<string, string> = { instagram: "Instagram post", youtube: "YouTube video", webpage: "Web page" };

/** The facts of a post once, as one plain sentence each, the way a museum
 * labels a video. Only what the post really carries. */
export function facts(post: ClientPost): string {
  const out: string[] = [];
  const pictures = post.media_urls.filter((url) => /\.(jpe?g|png|webp|gif)$/i.test(url)).length;
  const reels = post.media_urls.filter((url) => /\.(mp4|mov|webm)$/i.test(url)).length;
  if (reels > 0) out.push(reels > 1 ? `${reels} reels.` : "Reel.");
  else if (pictures > 1) out.push(`Carousel, ${pictures} pictures.`);
  else if (pictures === 1) out.push("Picture.");
  else out.push(`${KIND_WORDS[post.content_type] ?? cap(post.content_type || "post")}.`);
  if (post.post_date) out.push(`Posted ${longDate(post.post_date)}.`);
  if (post.date_saved) out.push(`Saved ${longDate(post.date_saved)}.`);
  const languages = post.language.filter((language) => language && language !== "other" && !/no dialogue/i.test(language));
  if (languages.length) out.push(`In ${languages.map(cap).join(" and ")}.`);
  return out.join(" ");
}

/** The model's summary often opens with housekeeping. Leave that out; the
 * words themselves stay as written. */
export function summaryText(summary: string | null | undefined): string {
  const s = (summary ?? "")
    .replace(/\*\*/g, "")
    .replace(/^\s*Classification:\s*[A-Za-z_ ]+\.?\s*/i, "")
    .replace(/^[-–•\s]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return s ? curl(cap(s)) : "";
}

/** 72.4 -> "1:12" */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
