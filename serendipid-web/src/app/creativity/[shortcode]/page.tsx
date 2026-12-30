import { notFound } from "next/navigation";
import CreativeReel from "@/components/CreativeReel";
import type { MediaJump } from "@/components/MediaViewer";
import { fetchCreativePost, fetchCreativeResearch, fetchCreativeStatus, SerendipidApiError } from "@/lib/apiClient";
import { getPostByShortcode } from "@/lib/cache";
import { loadLibraryNames, type PostNames } from "@/lib/postNames";
import { toDisplayPost } from "@/lib/posts";
import { skinView } from "@/skins/server";
import type { CreativePost, CreativeResearchList, CreativeStatus, Post } from "@/types/domain";

function parseJump(t: unknown, slide: unknown): MediaJump | undefined {
  if (typeof t === "string" && Number(t) >= 0) return { time: Number(t) };
  if (typeof slide === "string" && Number(slide) >= 1) return { slide: Number(slide) };
  return undefined;
}

export default async function CreativePostPage(props: PageProps<"/creativity/[shortcode]">) {
  const { shortcode } = await props.params;
  const { t, slide } = await props.searchParams;

  let loaded: [Post | undefined, CreativePost, CreativeStatus, CreativeResearchList | null, PostNames];
  try {
    const post = await getPostByShortcode(shortcode);
    if (!post) notFound();
    const [creative, status, research] = await Promise.all([
      fetchCreativePost(shortcode),
      fetchCreativeStatus(),
      fetchCreativeResearch({ shortcode }),
    ]);
    const teachers = (creative.techniques ?? []).flatMap((technique) => technique.teachers);
    loaded = [post, creative, status, research, teachers.length ? await loadLibraryNames(teachers) : new Map()];
  } catch (err) {
    if (!(err instanceof SerendipidApiError)) throw err;
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">{err.message}</div>
    );
  }

  const [post, creative, status, research, names] = loaded;
  const record = {
    post: toDisplayPost(post!),
    creative,
    initialJump: parseJump(t, slide),
    lookUsd: status.look_usd,
    names,
    research,
  };
  // A web style may draw the record its own way (src/skins).
  const View = await skinView("Record");
  if (View) return <View {...record} />;
  return <CreativeReel {...record} />;
}
