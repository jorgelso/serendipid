import { fetchCreativePost } from "@/lib/apiClient";
import { getExport } from "@/lib/cache";
import type { PostViewProps } from "../../types";
import { why } from "../lib/words";
import { atlasPosts, loadArchive, plateKey } from "../server/archive";
import PostSheet from "./PostSheet";

type Named = Pick<PostViewProps["post"], "shortcode" | "username" | "tags" | "category">;
const tied = (post: Named) => ({ id: post.shortcode, user: post.username, tags: post.tags.map((tag) => tag.replace(/^#/, "")), categories: post.category });

/** One save on the board. */
export default async function Post({ post, related }: PostViewProps) {
  const [archive, { collections }, creative] = await Promise.all([loadArchive(), getExport(), fetchCreativePost(post.shortcode).catch(() => null)]);
  const at = archive.posts.findIndex((other) => other.shortcode === post.shortcode);
  const around = [archive.posts[at - 1], archive.posts[at + 1]];
  const near = related.flatMap((other) => archive.byId.get(other.shortcode) ?? []);
  const self = archive.byId.get(post.shortcode) ?? post;
  const drawn = new Map((await atlasPosts([self, ...near, ...around.filter(Boolean)], archive)).map((print) => [print.id, print]));
  const similarity = new Map(related.map((other) => [other.shortcode, other.similarity]));
  return (
    <PostSheet
      key={post.shortcode}
      post={post}
      print={drawn.get(post.shortcode)!}
      total={archive.posts.length}
      month={plateKey(archive, self)}
      newer={drawn.get(around[0]?.shortcode) ?? null}
      older={drawn.get(around[1]?.shortcode) ?? null}
      folders={collections.filter((folder) => folder.post_ids.includes(post.shortcode)).map((folder) => folder.name)}
      creative={creative && { inScope: creative.in_scope === true, analysed: creative.record !== null, reference: creative.reference, seconds: creative.measured?.duration_s ?? null }}
      kin={near.map((other) => ({
        post: drawn.get(other.shortcode)!,
        match: Math.round((similarity.get(other.shortcode) ?? 0) * 100),
        why: why(tied(post), tied(other)),
      }))}
    />
  );
}
