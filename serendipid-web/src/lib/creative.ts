import type {
  CreativeJobState,
  CreativeLibraryEntry,
  CreativeLookKind,
  CreativeMatch,
  CreativeRole,
  CreativeStatus,
  CreativeTechniqueGroup,
  Post,
} from "@/types/domain";
import { fetchCreativeLibrary, fetchCreativeTechniques, searchCreative } from "./apiClient";
import { getExport } from "./cache";
import { lookKey, type LookKey } from "./creativeLabels";
import { resolveThumbnailUrl, sortPostsByDateSaved } from "./posts";

export interface CreativeCardData {
  shortcode: string;
  username: string;
  thumbnail: string | null;
  // The sentence of the record, or the post's own title before there is one.
  text: string;
  role: CreativeRole | null;
  crafts: string[];
  looks: LookKey[];
  techniques: LookKey[];
  reference: boolean;
  job: CreativeJobState | null;
  error: string | null;
  // Set in search results.
  matches: CreativeMatch[];
}

export interface LibraryQuery {
  craft?: string;
  role?: CreativeRole;
  q?: string;
  // Moods, styles, themes and techniques. A post must have all of them.
  looks?: LookKey[];
  // Only posts the owner marked as a reference.
  reference?: boolean;
}

export interface LibraryData {
  // Analysed posts that fit the query; newest saved first, or best match first.
  // Among the references, also those without a record.
  cards: CreativeCardData[];
  // Posts without a record, newest saved first.
  pending: CreativeCardData[];
  // Posts per craft and per type, and references, each counted within the other filters.
  crafts: Map<string, number>;
  roles: Map<CreativeRole, number>;
  references: number;
  status: CreativeStatus;
}

export const LOOK_KINDS: CreativeLookKind[] = ["styles", "moods", "themes"];

function count<T>(values: T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return new Map([...counts].sort((a, b) => b[1] - a[1]));
}

function toCard(post: Post, entry: CreativeLibraryEntry, matches: CreativeMatch[] = []): CreativeCardData {
  return {
    shortcode: post.shortcode,
    username: post.username,
    thumbnail: resolveThumbnailUrl(post.thumbnail, post),
    text: entry.one_line ?? (post.title || "Untitled reel"),
    role: entry.role,
    crafts: entry.disciplines,
    looks: LOOK_KINDS.flatMap((kind) => entry.looks[kind].map((name) => lookKey(kind, name))),
    techniques: (entry.techniques ?? []).map((name) => lookKey("techniques", name)),
    reference: entry.reference,
    job: entry.job,
    error: entry.error,
    matches,
  };
}

/** The /creativity Library: the backend's list joined with the cached export.
 * The list itself is not cached, so a finished analysis shows at once. */
export async function loadLibrary({ craft, role, q, looks = [], reference }: LibraryQuery): Promise<LibraryData> {
  const [{ posts }, library, results] = await Promise.all([
    getExport(),
    fetchCreativeLibrary(),
    q ? searchCreative(q) : null,
  ]);
  const entries = new Map(library.posts.map((entry) => [entry.shortcode, entry]));
  const matches = new Map(results?.map((result) => [result.shortcode, result.matches]));

  const all = sortPostsByDateSaved(posts.filter((post) => entries.has(post.shortcode))).map((post) =>
    toCard(post, entries.get(post.shortcode)!, matches.get(post.shortcode))
  );

  let cards = all.filter((card) => looks.every((look) => card.looks.includes(look) || card.techniques.includes(look)));
  if (results) {
    const rank = new Map(results.map((result, i) => [result.shortcode, i]));
    cards = cards
      .filter((card) => rank.has(card.shortcode))
      .sort((a, b) => rank.get(a.shortcode)! - rank.get(b.shortcode)!);
  }
  const inCraft = (card: CreativeCardData) => !craft || card.crafts.includes(craft);
  const inRole = (card: CreativeCardData) => !role || card.role === role;
  const listed = (card: CreativeCardData) => (reference ? card.reference : card.role !== null);
  return {
    cards: cards.filter((card) => listed(card) && inCraft(card) && inRole(card)),
    pending: all.filter((card) => card.role === null),
    crafts: count(cards.filter((card) => listed(card) && inRole(card)).flatMap((card) => card.crafts)),
    roles: count(cards.filter((card) => listed(card) && inCraft(card)).flatMap((card) => card.role ?? [])),
    references: cards.filter((card) => card.reference && inCraft(card) && inRole(card)).length,
    status: library.status,
  };
}

export interface LookGroup {
  key: LookKey;
  count: number;
  // Finished works first, then newest saved first.
  thumbnails: string[];
  crafts: string[];
  // Saved posts that teach or equip rather than show a finished work.
  helpers: number;
}

export interface LooksData {
  // Per kind, most posts first.
  groups: Record<CreativeLookKind, LookGroup[]>;
  // Two that share more posts than their sizes explain, most striking first.
  together: { keys: [LookKey, LookKey]; count: number }[];
  techniques: CreativeTechniqueGroup[];
  analysed: number;
}

const TOGETHER_POSTS = 4;
const TOGETHER_LIFT = 1.5;

/** The /creativity/looks page: which moods, styles, themes and techniques come back across the Library. Only counting. */
export async function loadLooks(): Promise<LooksData> {
  const [{ cards }, techniques] = await Promise.all([loadLibrary({}), fetchCreativeTechniques()]);
  const byLook = new Map<LookKey, CreativeCardData[]>();
  for (const card of cards) {
    for (const key of card.looks) byLook.set(key, [...(byLook.get(key) ?? []), card]);
  }

  const toGroup = ([key, posts]: [LookKey, CreativeCardData[]]): LookGroup => {
    const works = posts.filter((card) => card.role === "work");
    const rest = posts.filter((card) => card.role !== "work");
    return {
      key,
      count: posts.length,
      thumbnails: [...works, ...rest].flatMap((card) => card.thumbnail ?? []).slice(0, 4),
      crafts: [...count(posts.flatMap((card) => card.crafts)).keys()].slice(0, 3),
      helpers: posts.filter((card) => card.role === "tutorial" || card.role === "tool_or_resource").length,
    };
  };
  const sorted = [...byLook].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(toGroup);
  const ofKind = (kind: CreativeLookKind) => sorted.filter((group) => group.key.startsWith(`${kind}:`));

  const pairs = new Map<string, { keys: [LookKey, LookKey]; count: number }>();
  for (const card of cards) {
    card.looks.forEach((a, i) => {
      for (const b of card.looks.slice(i + 1)) {
        const id = `${a}|${b}`;
        pairs.set(id, { keys: [a, b], count: (pairs.get(id)?.count ?? 0) + 1 });
      }
    });
  }
  // How many times more often than by chance the two meet.
  const lift = ({ keys: [a, b], count: n }: { keys: [LookKey, LookKey]; count: number }) =>
    (n * cards.length) / (byLook.get(a)!.length * byLook.get(b)!.length);
  const together = [...pairs.values()]
    // Two moods or two styles of one post say the same thing twice.
    .filter((p) => p.count >= TOGETHER_POSTS && lift(p) >= TOGETHER_LIFT && p.keys[0].split(":")[0] !== p.keys[1].split(":")[0])
    .sort((a, b) => b.count * Math.log(lift(b)) - a.count * Math.log(lift(a)))
    .slice(0, 16);

  return { groups: { styles: ofKind("styles"), moods: ofKind("moods"), themes: ofKind("themes") }, together, techniques, analysed: cards.length };
}
