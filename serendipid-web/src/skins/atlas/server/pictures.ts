// The size and the mean colour of every thumbnail: a print keeps the shape of
// its picture, and the ruler of months is made of these colours. Server only.
//
// Each picture is read once from the backend and the result kept in
// .next/cache, so a restart does not read the whole archive again. `sharp`
// comes with Next.js; without it every print is 9 by 16 and the ruler is grey.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { proxyBackendFile } from "@/lib/apiClient";
import { parseImageDataUri, thumbnailVersion } from "@/lib/posts";
import type { Post } from "@/types/domain";

/** Width, height, mean colour. */
type Measure = [number, number, string];

interface Store {
  known: Map<string, Measure>;
  loaded: Promise<void> | null;
  /** Read in the background, one run at a time. */
  running: Promise<void> | null;
  failed: Set<string>;
}

const holder = globalThis as unknown as { __atlasPictures?: Store };
const store: Store = (holder.__atlasPictures ??= { known: new Map(), loaded: null, running: null, failed: new Set() });

const FILE = path.join(process.cwd(), ".next", "cache", "atlas-pictures.json");
const AT_ONCE = 8;

const keyOf = (post: Post) => `${post.shortcode} ${thumbnailVersion(post)}`;

export const measureOf = (post: Post): Measure | undefined => store.known.get(keyOf(post));

function load(): Promise<void> {
  return (store.loaded ??= readFile(FILE, "utf8")
    .then((text) => {
      for (const [key, value] of Object.entries(JSON.parse(text) as Record<string, Measure>)) store.known.set(key, value);
    })
    .catch(() => {}));
}

async function save(): Promise<void> {
  try {
    await mkdir(path.dirname(FILE), { recursive: true });
    await writeFile(FILE, JSON.stringify(Object.fromEntries(store.known)));
  } catch {
    // A read-only deployment: the measures last as long as the process.
  }
}

async function bytesOf(thumbnail: string): Promise<Buffer | null> {
  const inline = parseImageDataUri(thumbnail);
  if (inline) return Buffer.from(inline.base64, "base64");
  if (!thumbnail.startsWith("/static/")) return null;
  const response = await proxyBackendFile("static", thumbnail.slice("/static/".length).split("/"), new Headers());
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
}

async function measure(post: Post): Promise<void> {
  const key = keyOf(post);
  if (!post.thumbnail || store.known.has(key) || store.failed.has(key)) return;
  try {
    const bytes = await bytesOf(post.thumbnail);
    if (!bytes) throw new Error("no picture");
    const { default: sharp } = await import("sharp");
    const { width, height } = await sharp(bytes).metadata();
    const { data, info } = await sharp(bytes).resize(8, 8, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c++) sum[c] += data[i + Math.min(c, info.channels - 1)];
    const pixels = data.length / info.channels;
    store.known.set(key, [width, height, `#${sum.map((value) => Math.round(value / pixels).toString(16).padStart(2, "0")).join("")}`]);
  } catch {
    store.failed.add(key);
  }
}

async function measureAll(posts: Post[]): Promise<void> {
  const queue = posts.filter((post) => post.thumbnail && !store.known.has(keyOf(post)) && !store.failed.has(keyOf(post)));
  if (queue.length === 0) return;
  let next = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < queue.length) await measure(queue[next++]);
    })
  );
  await save();
}

/** Measures these posts now, waiting `ms` at most, and the rest of the archive in the background. */
export async function measurePictures(now: Post[], rest: Post[], ms = 2500): Promise<void> {
  await load();
  const work = measureAll(now);
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, ms))]);
  store.running ??= work
    .then(() => measureAll(rest))
    .catch(() => {})
    .finally(() => {
      store.running = null;
    });
}
