// References with their pictures measured. Server only.
import type { CreativeCardData } from "@/lib/creative";
import type { Post } from "@/types/domain";
import { langCode, splitTitle, type AtlasPost } from "../lib/words";
import { atlasPosts, type Archive } from "../server/archive";
import { coloursOf, readColours } from "./colours";
import type { Ref } from "./refs";

function toRef(p: AtlasPost, post: Post, card: CreativeCardData | undefined): Ref {
  const title = splitTitle(p.title).head;
  return {
    id: p.id,
    n: p.n,
    title,
    line: card?.role ? card.text : title,
    user: p.user,
    role: card?.role ?? null,
    crafts: card?.crafts ?? [],
    looks: card?.looks ?? [],
    techniques: card?.techniques ?? [],
    reference: card?.reference ?? false,
    job: card?.job ?? null,
    error: card?.error ?? null,
    lang: langCode(p.languages),
    thumb: p.thumb,
    w: p.w,
    h: p.h,
    ...coloursOf(post),
    kind: p.kind,
    slides: p.slides,
  };
}

/** The posts with these ids, in their order. `cards` is what the Library knows about them. */
export async function toRefs(ids: string[], cards: CreativeCardData[], archive: Archive): Promise<Ref[]> {
  const posts = ids.flatMap((id) => archive.byId.get(id) ?? []);
  const known = new Map(cards.map((card) => [card.shortcode, card]));
  const [drawn] = await Promise.all([atlasPosts(posts, archive), readColours(posts)]);
  return drawn.map((p, i) => toRef(p, posts[i], known.get(p.id)));
}
