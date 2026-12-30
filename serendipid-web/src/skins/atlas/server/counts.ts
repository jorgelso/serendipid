// What the sections plate counts. Server only.
import { cookies } from "next/headers";
import { fetchBoards, fetchCreativeProjects, fetchCreativeStatus, fetchStudyGuideCollections } from "@/lib/apiClient";
import { getExport } from "@/lib/cache";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { UNDATED } from "../lib/words";
import { loadArchive } from "./archive";

export interface PlateCounts {
  saves: number;
  /** First and last year with a save, or null when no save has a date. */
  years: [string, string] | null;
  /** By address: a number and what it counts. */
  links: Record<string, [number, string]>;
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
/** Tags on this many saves come back. */
const RECURRING = 5;

const length = (list: Promise<{ length: number }>) => list.then((found) => found.length).catch(() => null);

/** Counted from the cached export and three small lists. Null when the archive
 * cannot be read, and for somebody who is not signed in: the shell is also
 * drawn around /login. */
export async function loadCounts(): Promise<PlateCounts | null> {
  if (!verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value)) return null;
  try {
    const [{ posts }, archive, references, projects, boards, guides] = await Promise.all([
      getExport(),
      loadArchive(),
      fetchCreativeStatus().then((status) => status.analysed).catch(() => null),
      length(fetchCreativeProjects()),
      length(fetchBoards()),
      length(fetchStudyGuideCollections().then((found) => found.data)),
    ]);
    const dates = posts.flatMap((post) => post.date_saved ?? []).sort();
    const yearAgo = new Date(Date.now() - YEAR_MS).toISOString();
    const tags = new Map<string, number>();
    for (const post of posts) for (const tag of post.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    const links: Record<string, [number | null, string]> = {
      "/": [archive.months.filter((month) => month.key !== UNDATED).length, "plates"],
      "/browse": [new Set(posts.flatMap((post) => post.category)).size, "categories"],
      "/search": [posts.length, "saves"],
      "/rediscovery": [dates.filter((date) => date < yearAgo).length, "over a year old"],
      "/eloquent": [posts.filter((post) => post.is_eloquent === 1).length, "well spoken"],
      "/space": [posts.length, "points on a map"],
      "/topics": [[...tags.values()].filter((count) => count >= RECURRING).length, "recurring tags"],
      "/creativity": [references, "references"],
      "/creativity/projects": [projects, "projects"],
      "/boards": [boards, "boards"],
      "/study-guides": [guides, "sets of guides"],
    };
    return {
      saves: posts.length,
      years: dates.length ? [dates[0].slice(0, 4), dates[dates.length - 1].slice(0, 4)] : null,
      links: Object.fromEntries(Object.entries(links).filter((entry): entry is [string, [number, string]] => entry[1][0] !== null)),
    };
  } catch {
    return null;
  }
}
