// How a title is set. A second part becomes the deck only where its writer made
// one: after a colon, a dash, a bracket or a question. Nothing is cut.
import type { CSSProperties } from "react";

export interface Headline {
  head: string;
  deck: string;
}

const PARTS = [/^(.{5,90}?)\s*:\s+(.+)$/, /^(.{8,90}?)(?:\s*[–—]\s+|\s+[-|]\s+)(.+)$/, /^(.{8,90}?)\s+\((.+)\)$/, /^(.{10,90}?[?!])\s+(\S.*)$/];
const closed = (text: string) => (text.match(/\(/g)?.length ?? 0) === (text.match(/\)/g)?.length ?? 0);

export function headline(title: string | null): Headline {
  const whole = (title ?? "").replace(/\s+/g, " ").trim() || "Untitled reel";
  const found = PARTS.map((part) => whole.match(part))
    .filter((match): match is RegExpMatchArray => match !== null && closed(match[1]) && closed(match[2]))
    .sort((a, b) => a[1].length - b[1].length)[0];
  return found ? { head: found[1], deck: found[2] } : { head: whole, deck: "" };
}

/** Sets the size of a headline from its length, so that it fills about
 * `depth` of the width of its column in height and its longest word fits.
 * The column must be a container (`container-type: inline-size`). */
export function fit(text: string, depth: number, face: "display" | "poster" = "display"): CSSProperties {
  const [width, leading] = face === "poster" ? [0.4, 0.92] : [0.47, 1.02];
  const longest = Math.max(...text.split(/[\s-]/).map((word) => word.length));
  const size = Math.min(Math.sqrt(depth / (text.length * width * leading)), 0.94 / (longest * (width + 0.06)));
  return { "--per-fit": `${(size * 100).toFixed(2)}cqi` } as CSSProperties;
}

/** The first whole sentences of a text, up to about `max` characters. */
export function opening(text: string | null, max = 260): string {
  const sentences = (text ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) ?? [];
  let out = "";
  for (const sentence of sentences) {
    if (out && out.length + sentence.length > max) break;
    out += sentence;
  }
  return out.trim();
}
