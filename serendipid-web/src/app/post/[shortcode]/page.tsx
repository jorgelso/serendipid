import { notFound } from "next/navigation";
import { SerendipidApiError } from "@/lib/apiClient";
import { getEmbeddings, getExport } from "@/lib/cache";
import { toDisplayPost } from "@/lib/posts";
import { findRelatedPosts } from "@/lib/clustering";
import type { ClientPost } from "@/types/domain";
import PostDetail from "@/components/PostDetail";
import CreativityPanel from "@/components/CreativityPanel";
import PostCard from "@/components/PostCard";
import MasonryGrid from "@/components/MasonryGrid";
import { skinView } from "@/skins/server";

interface PageData {
  post: ClientPost;
  related: (ClientPost & { similarity: number })[];
}

async function loadPostPage(shortcode: string): Promise<PageData | null> {
  const { posts } = await getExport();
  const rawPost = posts.find((p) => p.shortcode === shortcode);
  if (!rawPost) return null;

  const relatedScored = findRelatedPosts(rawPost, posts, await getEmbeddings(), 8);
  const byShortcode = new Map(posts.map((p) => [p.shortcode, p]));
  const related = relatedScored
    .map((r) => {
      const raw = byShortcode.get(r.shortcode);
      return raw ? { ...toDisplayPost(raw), similarity: r.similarity } : null;
    })
    .filter((p): p is ClientPost & { similarity: number } => Boolean(p));

  return { post: toDisplayPost(rawPost), related };
}

export default async function PostPage(props: PageProps<"/post/[shortcode]">) {
  const { shortcode } = await props.params;

  let data: PageData | null = null;
  let errorMessage: string | null = null;

  try {
    data = await loadPostPage(shortcode);
  } catch (err) {
    errorMessage =
      err instanceof SerendipidApiError ? err.message : "Something went wrong loading this post.";
  }

  if (!errorMessage && !data) {
    notFound();
  }

  // A web style may draw the post its own way (src/skins).
  const View = data ? await skinView("Post") : undefined;
  if (View && data) return <View post={data.post} related={data.related} />;

  return (
    <div data-ui="page" className="mx-auto max-w-4xl px-5 py-8">
      {errorMessage && (
        <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
          {errorMessage}
        </div>
      )}

      {data && (
        <>
          <PostDetail initialPost={data.post} showFullDetails />
          <CreativityPanel shortcode={data.post.shortcode} />

          {data.related.length > 0 && (
            <section data-ui="section" className="mt-10">
              <h2 data-ui="heading" className="font-display font-semibold text-lg mb-4">Related</h2>
              <MasonryGrid>
                {data.related.map((post) => (
                  <PostCard key={post.shortcode} post={post} />
                ))}
              </MasonryGrid>
            </section>
          )}
        </>
      )}
    </div>
  );
}
