// The strip of colours under a print, and whether its picture was saved with
// rounded corners in it. Each thumbnail is read once from the backend and the
// result kept in .next/cache, as ../server/pictures.ts does with its size.
// Server only.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { proxyBackendFile } from "@/lib/apiClient";
import { parseImageDataUri, thumbnailVersion } from "@/lib/posts";
import type { Post } from "@/types/domain";

interface Colours {
  palette: string[];
  rounded: boolean;
}

interface Store {
  known: Map<string, Colours>;
  loaded: Promise<void> | null;
  /** The pictures being read now, or read without success. */
  asked: Map<string, Promise<void>>;
}

const holder = globalThis as unknown as { __atlasColours?: Store };
const store: Store = (holder.__atlasColours ??= { known: new Map(), loaded: null, asked: new Map() });

const FILE = path.join(process.cwd(), ".next", "cache", "atlas-colours.json");
const AT_ONCE = 8;
const COLOURS = 6;
/** The picture is read at this width, by picking pixels and not by mixing them:
 * a mixed corner is no longer dark. */
const WIDTH = 96;
const CORNER = 8;
/** Raise it when something else is read from a picture, so that the kept results are read again. */
const VERSION = 2;

const keyOf = (post: Post) => `${VERSION} ${post.shortcode} ${thumbnailVersion(post)}`;

export const coloursOf = (post: Post): Colours => store.known.get(keyOf(post)) ?? { palette: [], rounded: false };

async function bytesOf(thumbnail: string): Promise<Buffer> {
  const inline = parseImageDataUri(thumbnail);
  if (inline) return Buffer.from(inline.base64, "base64");
  if (!thumbnail.startsWith("/static/")) throw new Error("not on the backend");
  const response = await proxyBackendFile("static", thumbnail.slice("/static/".length).split("/"), new Headers());
  if (!response.ok) throw new Error("no picture");
  return Buffer.from(await response.arrayBuffer());
}

type Pixel = [number, number, number];
const light = ([r, g, b]: Pixel) => 0.299 * r + 0.587 * g + 0.114 * b;

/** The colours a picture is mostly made of, most first (k-means from an even start). */
function paletteOf(pixels: Pixel[]): string[] {
  const byLight = [...pixels].sort((a, b) => light(a) - light(b));
  let means = Array.from({ length: COLOURS }, (_, i) => byLight[Math.floor(((i + 0.5) / COLOURS) * byLight.length)]);
  let counts: number[] = [];
  for (let round = 0; round < 10; round++) {
    const sums = means.map(() => [0, 0, 0, 0]);
    for (const [r, g, b] of pixels) {
      let best = 0;
      let nearest = Infinity;
      for (let i = 0; i < means.length; i++) {
        const [x, y, z] = means[i];
        const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
        if (d < nearest) {
          nearest = d;
          best = i;
        }
      }
      const sum = sums[best];
      sum[0] += r;
      sum[1] += g;
      sum[2] += b;
      sum[3]++;
    }
    counts = sums.map((sum) => sum[3]);
    means = sums.map(([r, g, b, n], i) => (n ? [r / n, g / n, b / n] : means[i]));
  }
  return means
    .map((mean, i) => ({ mean, n: counts[i] }))
    .filter(({ n }) => n > 0)
    .sort((a, b) => b.n - a.n)
    .map(({ mean }) => `#${mean.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`);
}

/** Dark corners on a picture that is not dark beside them. */
function isRounded(at: (x: number, y: number) => Pixel, height: number): boolean {
  const x1 = WIDTH - 1;
  const y1 = height - 1;
  const corners = [
    [0, 0, CORNER, CORNER],
    [x1, 0, x1 - CORNER, CORNER],
    [0, y1, CORNER, y1 - CORNER],
    [x1, y1, x1 - CORNER, y1 - CORNER],
  ];
  return corners.filter(([x, y, xi, yi]) => light(at(x, y)) < 30 && light(at(xi, yi)) > light(at(x, y)) + 30).length >= 3;
}

type Sharp = (typeof import("sharp"))["default"];

async function read(post: Post, sharp: Sharp): Promise<void> {
  const { data, info } = await sharp(await bytesOf(post.thumbnail!)).resize({ width: WIDTH, kernel: "nearest", fastShrinkOnLoad: false }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number): Pixel => {
    const i = (y * info.width + x) * info.channels;
    // A grey picture has one channel.
    return [0, 1, 2].map((c) => data[i + Math.min(c, info.channels - 1)]) as Pixel;
  };
  // Every other pixel of every other row is enough for the colours.
  const pixels: Pixel[] = [];
  for (let y = 0; y < info.height; y += 2) for (let x = 0; x < info.width; x += 2) pixels.push(at(x, y));
  store.known.set(keyOf(post), { palette: paletteOf(pixels), rounded: isRounded(at, info.height) });
}

async function readAll(posts: Post[]): Promise<void> {
  const queue = posts.filter((post) => post.thumbnail && !store.known.has(keyOf(post)) && !store.asked.has(keyOf(post)));
  if (!queue.length) return;
  const { default: sharp } = await import("sharp");
  let next = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < queue.length) {
        const post = queue[next++];
        // A picture that cannot be read has no strip, and is not asked for again.
        const work = read(post, sharp).catch(() => {});
        store.asked.set(keyOf(post), work);
        await work;
      }
    })
  );
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(Object.fromEntries(store.known)));
}

/** Reads the colours of these posts, waiting `ms` at most: the rest is there the next time. */
export async function readColours(posts: Post[], ms = 2500): Promise<void> {
  store.loaded ??= readFile(FILE, "utf8")
    .then((text) => {
      for (const [key, value] of Object.entries(JSON.parse(text) as Record<string, Colours>)) store.known.set(key, value);
    })
    .catch(() => {});
  await store.loaded;
  // Without `sharp`, or on a read-only disk, the prints have no strip or lose it with the process.
  await Promise.race([readAll(posts).catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
}
