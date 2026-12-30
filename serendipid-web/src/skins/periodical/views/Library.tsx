import Link from "next/link";
import CreativeFilters from "@/components/CreativeFilters";
import CreativeGrid from "@/components/CreativeGrid";
import CreativeStatusBar from "@/components/CreativeStatusBar";
import type { LibraryViewProps } from "../../types";

export default function Library({ query, data, filtered, listKey }: LibraryViewProps) {
  const { cards, pending, status } = data;
  return (
    <div className="per-lib">
      <header className="per-lib-head">
        <p>
          <b>{cards.length.toLocaleString("en")}</b> {filtered ? "that fit" : "in the Library"}
        </p>
        <CreativeStatusBar
          status={status}
          pending={pending.filter((card) => card.job === null || card.job === "failed").map((card) => card.shortcode)}
        />
      </header>
      {status.analysed > 0 && <CreativeFilters query={query} data={data} />}
      {cards.length > 0 && <CreativeGrid key={listKey} cards={cards} />}
      {cards.length === 0 && query.reference && (
        <p data-ui="notice" data-tone="empty">
          No references here. Choose “Mark as a reference” on a post when you want to do something like it.
        </p>
      )}
      {cards.length === 0 && filtered && !query.reference && (
        <p data-ui="notice" data-tone="empty">
          No analysed post fits. {pending.length > 0 && "Posts that were not analysed yet are not searched."}
        </p>
      )}
      {status.total === 0 && (
        <p data-ui="notice" data-tone="empty">
          No creative posts yet. Sorting finds them among the posts you saved.
        </p>
      )}
      {!filtered && pending.length > 0 && (
        <section data-ui="section" className="per-lib-pending">
          <h2 data-ui="heading">Not analysed yet</h2>
          <CreativeGrid cards={pending} />
        </section>
      )}
      {!filtered && status.manual && (
        <p className="per-lib-manual">
          Before the app could do this, part of the collection was analysed by hand.{" "}
          <Link href="/creativity/manual">See those results</Link>
        </p>
      )}
    </div>
  );
}
