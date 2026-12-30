import { loadLibrary } from "@/lib/creative";
import type { LibraryViewProps } from "../../types";
import { loadArchive } from "../server/archive";
import LibrarySheet from "./LibrarySheet";
import { toRefs } from "./loadRefs";

/** The Library: every creative reference as a contact sheet ordered by craft,
 * and the same references as a ledger. A filter lights what fits and leaves the
 * rest in its place, so the page always gets the whole Library, and every
 * match of a search whatever else is filtered. */
export default async function Library({ query, data, filtered }: LibraryViewProps) {
  const { q, craft, role, looks, reference } = query;
  const narrowed = Boolean(craft || role || looks?.length || reference);
  const [whole, searched, archive] = await Promise.all([filtered ? loadLibrary({}) : data, q && narrowed ? loadLibrary({ q }) : data, loadArchive()]);
  const cards = [...whole.cards, ...whole.pending];
  return (
    <LibrarySheet
      refs={await toRefs(cards.map((card) => card.shortcode), cards, archive)}
      status={data.status}
      queue={whole.pending.filter((card) => card.job === null || card.job === "failed").map((card) => card.shortcode)}
      found={q ? { q, matches: new Map(searched.cards.map((card) => [card.shortcode, card.matches])) } : null}
    />
  );
}
