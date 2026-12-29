import type { CreativeIdea } from "@/types/domain";
import { fetchCreativeLibrary } from "./apiClient";
import { getExport } from "./cache";
import { resolveThumbnailUrl } from "./posts";

/** A sentence and picture per post, for pages that mention posts. */
export type PostNames = Map<string, { text: string; thumbnail: string | null }>;

/** `sentences` say what a post is; without one its title is used. */
export async function loadPostNames(shortcodes: Iterable<string>, sentences: Map<string, string>): Promise<PostNames> {
  const { posts } = await getExport();
  const wanted = new Set(shortcodes);
  return new Map(
    posts
      .filter((post) => wanted.has(post.shortcode))
      .map((post) => [
        post.shortcode,
        { text: sentences.get(post.shortcode) ?? (post.title || "Untitled reel"), thumbnail: resolveThumbnailUrl(post.thumbnail, post) },
      ])
  );
}

/** Names for posts of the Library, by the sentence of their record. */
export async function loadLibraryNames(shortcodes: Iterable<string>): Promise<PostNames> {
  const { posts } = await fetchCreativeLibrary();
  return loadPostNames(shortcodes, new Map(posts.flatMap((post) => (post.one_line ? [[post.shortcode, post.one_line]] : []))));
}

export function postsOfIdea(idea: CreativeIdea): string[] {
  return [
    ...idea.lines.map((line) => line.source),
    ...(idea.left_out ?? []).map((entry) => entry.post),
    ...(idea.help ?? []).map((entry) => entry.post),
  ];
}

/** The posts an idea is made of, each once. */
export function sourcesOfIdea(idea: CreativeIdea, names: PostNames): string[] {
  return [...new Set(idea.lines.map((line) => line.source))].filter((source) => names.has(source));
}
