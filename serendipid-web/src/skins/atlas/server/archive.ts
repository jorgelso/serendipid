// The archive in the order it was saved: the number of a save, its month, and
// what a plate of the board needs. Server only: reads the cached export.
import { cache } from "react";
import { getExport } from "@/lib/cache";
import { classifyMedia } from "@/lib/media";
import { resolveThumbnailUrl, sortPostsByDateSaved } from "@/lib/posts";
import type { Post } from "@/types/domain";
import { splitTitle, UNDATED, type AtlasPost, type Pick } from "../lib/words";
import { measureOf, measurePictures } from "./pictures";

/** One month of the ruler, with a mark for each save, oldest first. */
export interface Month {
  /** "2026-12", or UNDATED. */
  key: string;
  /** Mean colours without the "#"; "" where the picture has not been measured. */
  marks: string[];
}

export interface Archive {
  /** Newest saved first; saves without a date at the end. */
  posts: Post[];
  byId: Map<string, Post>;
  /** Place in the order of saving, from 1. */
  numbers: Map<string, number>;
  /** Oldest month first, months without a save included. */
  months: { key: string; posts: Post[] }[];
  /** The year the ruler starts with. */
  from: number;
}

// A handful of saves from years before would stretch the ruler over empty
// months: the first year is the first that holds a hundredth of the archive.
function firstYear(years: Map<number, number>, total: number): number {
  const sorted = [...years.keys()].sort((a, b) => a - b);
  return sorted.find((year) => years.get(year)! >= total / 100) ?? sorted[0];
}

export const loadArchive = cache(async (): Promise<Archive> => {
  const posts = sortPostsByDateSaved((await getExport()).posts);
  const numbers = new Map(posts.map((post, i) => [post.shortcode, posts.length - i]));
  const years = new Map<number, number>();
  const byMonth = new Map<string, Post[]>();
  for (const post of posts) {
    if (!post.date_saved) continue;
    const key = post.date_saved.slice(0, 7);
    years.set(Number(key.slice(0, 4)), (years.get(Number(key.slice(0, 4))) ?? 0) + 1);
    byMonth.set(key, [...(byMonth.get(key) ?? []), post]);
  }
  const months: Archive["months"] = [];
  const from = firstYear(years, posts.length) ?? new Date().getUTCFullYear();
  const last = [...byMonth.keys()].sort().at(-1);
  if (last) {
    for (let year = from, month = 1; ; month === 12 ? ((year += 1), (month = 1)) : (month += 1)) {
      const key = `${year}-${String(month).padStart(2, "0")}`;
      months.push({ key, posts: (byMonth.get(key) ?? []).slice().reverse() });
      if (key >= last) break;
    }
  }
  const onRuler = new Set(months.map((month) => month.key));
  const stray = posts.filter((post) => !post.date_saved || !onRuler.has(post.date_saved.slice(0, 7)));
  if (stray.length) months.unshift({ key: UNDATED, posts: stray.reverse() });
  return { posts, byId: new Map(posts.map((post) => [post.shortcode, post])), numbers, months, from };
});

/** The plate a save hangs on. */
export const plateKey = (archive: Archive, post: Post) =>
  archive.months.find((month) => month.key === post.date_saved?.slice(0, 7))?.key ?? UNDATED;

/** What a save is, and of how many slides. The stored files also hold text files
 * and, beside a video, its cover: neither is a slide. */
function slidesOf(post: Post): { kind: AtlasPost["kind"]; slides: number } {
  const { videos, images } = classifyMedia(post.media_urls);
  const pictures = videos.length ? images.filter((url) => !/thumb/i.test(url.split("/").pop()!)) : images;
  const slides = videos.length + pictures.length;
  return { slides, kind: slides > 1 ? "carousel" : pictures.length ? "picture" : "video" };
}

export function toAtlasPost(post: Post, archive: Archive): AtlasPost {
  const [w, h, mean] = measureOf(post) ?? [9, 16, null];
  return {
    id: post.shortcode,
    n: archive.numbers.get(post.shortcode) ?? 0,
    title: post.title || "Untitled reel",
    user: post.username,
    tags: post.tags,
    categories: post.category,
    languages: post.language,
    saved: post.date_saved,
    posted: post.post_date,
    importance: post.importance,
    importanceSource: post.importance_source ?? null,
    importanceAi: post.ai_importance ?? null,
    url: post.url,
    thumb: resolveThumbnailUrl(post.thumbnail, post),
    w,
    h,
    mean,
    ...slidesOf(post),
  };
}

/** Atlas posts with their pictures measured; the rest of the archive follows in the background. */
export async function atlasPosts(posts: Post[], archive: Archive): Promise<AtlasPost[]> {
  await measurePictures(posts, archive.posts);
  return posts.map((post) => toAtlasPost(post, archive));
}

/** Every month of the ruler with a mark per save. */
export const rulerMonths = (archive: Archive): Month[] =>
  archive.months.map(({ key, posts }) => ({ key, marks: posts.map((post) => measureOf(post)?.[2].slice(1) ?? "") }));

const oneLine = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** The reasons of recommendations with the saves they name, found again by their
 * titles: the engine gives a reason as a sentence, its title cut at 60 letters. */
export async function resolvePicks(reasons: [string, string][]): Promise<Pick[]> {
  const archive = await loadArchive();
  const byTitle = new Map<string, Post>();
  for (const post of archive.posts) {
    const title = oneLine(post.title);
    const cut = title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title;
    if (title && !byTitle.has(cut)) byTitle.set(cut, post);
  }
  const found = reasons.flatMap(([id, reason]) => {
    const post = archive.byId.get(id);
    if (!post) return [];
    const named = reason.match(/^(.*?)\s*“(.+)”\s*(.*)$/);
    return [{ post, reason, named, cause: named ? (byTitle.get(named[2]) ?? null) : null }];
  });
  const all = [...new Set(found.flatMap((entry) => (entry.cause ? [entry.post, entry.cause] : [entry.post])))];
  const drawn = new Map((await atlasPosts(all, archive)).map((post) => [post.id, post]));
  return found.map(({ post, reason, named, cause }) => ({
    post: drawn.get(post.shortcode)!,
    verb: (named ? named[1] : reason).replace(/^[A-Z]/, (letter) => letter.toLowerCase()),
    after: named?.[3] ?? "",
    quoted: cause ? splitTitle(cause.title).head : (named?.[2] ?? ""),
    cause: cause ? drawn.get(cause.shortcode)! : null,
  }));
}
