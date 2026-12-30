import Link from "next/link";
import CreativeFilters from "@/components/CreativeFilters";
import CreativeGrid from "@/components/CreativeGrid";
import CreativeStatusBar from "@/components/CreativeStatusBar";
import { SerendipidApiError } from "@/lib/apiClient";
import { loadLibrary, type LibraryData, type LibraryQuery } from "@/lib/creative";
import { parseLooks, parseRole } from "@/lib/creativeLabels";
import { skinView } from "@/skins/server";

const text = (value: string | string[] | undefined) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export default async function LibraryPage(props: PageProps<"/creativity">) {
  const params = await props.searchParams;
  const query: LibraryQuery = {
    q: text(params.q)?.slice(0, 300),
    craft: text(params.craft),
    role: parseRole(params.role),
    looks: parseLooks(params.look),
    reference: params.reference === "1",
  };

  let data: LibraryData;
  try {
    data = await loadLibrary(query);
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading the Library."}
      </div>
    );
  }

  const { cards, pending, status } = data;
  const filtered = Boolean(query.q || query.craft || query.role || query.looks?.length || query.reference);
  // Remounts the grid for another query, so "Show more" starts over.
  const key = `${query.q}|${query.craft}|${query.role}|${query.looks}|${query.reference}`;

  // A web style may draw the Library its own way (src/skins).
  const View = await skinView("Library");
  if (View) return <View query={query} data={data} filtered={filtered} listKey={key} />;

  return (
    <>
      <CreativeStatusBar
        status={status}
        pending={pending.filter((card) => card.job === null || card.job === "failed").map((card) => card.shortcode)}
      />
      {status.analysed > 0 && <CreativeFilters query={query} data={data} />}
      {cards.length > 0 && <CreativeGrid key={key} cards={cards} />}
      {cards.length === 0 && query.reference && (
        <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">
          No references here. Press the bookmark on a post when you want to do something like it.
        </p>
      )}
      {cards.length === 0 && filtered && !query.reference && (
        <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">
          No analysed post fits. {pending.length > 0 && "Posts that were not analysed yet are not searched."}
        </p>
      )}
      {status.total === 0 && (
        <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">
          No creative posts yet. Sorting finds them among the posts you saved.
        </p>
      )}
      {!filtered && pending.length > 0 && (
        <section data-ui="section" className={cards.length ? "mt-12" : undefined}>
          <h2 data-ui="heading" className="mb-4 font-display text-xl font-semibold">Not analysed yet</h2>
          <CreativeGrid cards={pending} />
        </section>
      )}
      {!filtered && status.manual && (
        <p className="mt-12 border-t border-line pt-4 text-sm text-ink-muted">
          Before the app could do this, part of the collection was analysed by hand.{" "}
          <Link href="/creativity/manual" className="font-bold text-coral-ink">
            See those results
          </Link>
        </p>
      )}
    </>
  );
}
