import Link from "next/link";
import CreativeFilters from "@/components/CreativeFilters";
import CreativeGrid from "@/components/CreativeGrid";
import CreativeStatusBar from "@/components/CreativeStatusBar";
import type { LibraryViewProps } from "../../types";
import LibraryWall from "./LibraryWall";

export default function Library({ query, data, filtered, listKey }: LibraryViewProps) {
  const { cards, pending, status } = data;
  return (
    <div className="scr-lib">
      <CreativeStatusBar
        status={status}
        pending={pending.filter((card) => card.job === null || card.job === "failed").map((card) => card.shortcode)}
      />
      {status.analysed > 0 && <CreativeFilters query={query} data={data} />}
      {cards.length > 0 && <LibraryWall key={listKey} cards={cards} />}
      {cards.length === 0 && query.reference && (
        <p data-ui="notice" data-tone="empty">
          No references here. Press “Mark as a reference” on a post when you want to do something like it.
        </p>
      )}
      {cards.length === 0 && filtered && !query.reference && (
        <p data-ui="notice" data-tone="empty">
          No analysed post fits. {pending.length > 0 && "Posts that were not analysed yet are not searched."}
        </p>
      )}
      {status.total === 0 && (
        <p data-ui="notice" data-tone="empty">No creative posts yet. Sorting finds them among the posts you saved.</p>
      )}
      {!filtered && pending.length > 0 && (
        <section data-ui="section" className="scr-after">
          <h2 data-ui="heading">Not analysed yet</h2>
          <CreativeGrid cards={pending} />
        </section>
      )}
      {!filtered && status.manual && (
        <p className="scr-aside">
          Before the app could do this, part of the collection was analysed by hand.{" "}
          <Link href="/creativity/manual">See those results</Link>
        </p>
      )}
    </div>
  );
}
