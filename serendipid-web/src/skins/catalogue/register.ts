// The catalogue's register: the number of every entry, counted from the cached
// export. Server only.
//
// The backend keeps no running number. An accession number is the order in
// which a thing entered the catalogue, so it is counted from `analyzed_at`,
// the same order Home lists by: the first post ever analysed is No. 1 and the
// newest has the highest number.
import { cookies } from "next/headers";
import { getExport } from "@/lib/cache";
import { sortPostsByRecency } from "@/lib/posts";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import type { Post } from "@/types/domain";
import type { MastLine } from "./Chrome";
import { monthKey } from "./text";

export interface Register {
  total: number;
  /** Newest entry first. */
  order: Post[];
  numbers: Map<string, number>;
  /** Entries per month of entering, by "2026-12". */
  months: Record<string, number>;
  /** The earliest save date there is, or null. */
  since: string | null;
}

// One register per export payload: it is counted again only after a refetch.
const registers = new WeakMap<object, Register>();

export async function loadRegister(): Promise<Register> {
  const { posts } = await getExport();
  const known = registers.get(posts);
  if (known) return known;
  const order = sortPostsByRecency(posts);
  const numbers = new Map<string, number>();
  const months: Record<string, number> = {};
  let since: string | null = null;
  order.forEach((post, i) => {
    numbers.set(post.shortcode, order.length - i);
    const month = monthKey(post.analyzed_at);
    if (month) months[month] = (months[month] ?? 0) + 1;
    if (post.date_saved && (!since || post.date_saved < since)) since = post.date_saved;
  });
  const register = { total: order.length, order, numbers, months, since };
  registers.set(posts, register);
  return register;
}

/** The numbers of some posts, as a plain object for a client component. */
export async function numbersOf(shortcodes: Iterable<string>): Promise<Record<string, number>> {
  const { numbers } = await loadRegister();
  const out: Record<string, number> = {};
  for (const shortcode of shortcodes) {
    const number = numbers.get(shortcode);
    if (number) out[shortcode] = number;
  }
  return out;
}

/** What the masthead says about the whole catalogue. Null when the export
 * cannot be read, and for somebody who is not signed in: the shell is drawn
 * around /login too. */
export async function loadMastLine(): Promise<MastLine | null> {
  if (!verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value)) return null;
  try {
    const { total, since } = await loadRegister();
    return { total, since };
  } catch {
    return null;
  }
}
