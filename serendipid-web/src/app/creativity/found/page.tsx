import FindCard from "@/components/FindCard";
import TasteList from "@/components/TasteList";
import { fetchCreativeFinds, fetchCreativeTaste, SerendipidApiError } from "@/lib/apiClient";
import { loadLibraryNames, type PostNames } from "@/lib/postNames";
import type { CreativeFinds, CreativeTaste } from "@/types/domain";

// Opening the page makes this week's finds.
export const dynamic = "force-dynamic";

export default async function FoundPage() {
  let data: [CreativeFinds, CreativeTaste, PostNames];
  try {
    const [finds, taste] = await Promise.all([fetchCreativeFinds(), fetchCreativeTaste()]);
    const posts = [...[...finds.week, ...finds.kept].flatMap((find) => find.posts), ...taste.claims.flatMap((claim) => [...claim.posts, ...claim.against])];
    data = [finds, taste, await loadLibraryNames(posts)];
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading this page."}
      </div>
    );
  }

  const [{ week, kept, since }, taste, names] = data;
  return (
    <>
      <p data-ui="page-intro" className="max-w-prose text-sm text-ink-muted">
        Up to three things a week that you did not look for, found by comparing what you saved. It costs nothing and never
        sends a notification. When nothing is good enough, nothing new comes.
        {since && ` These are from ${new Date(since).toLocaleDateString("en", { month: "long", day: "numeric", timeZone: "UTC" })}.`}
      </p>
      {week.length > 0 ? (
        <div data-ui="grid" className="mt-5 grid items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
          {week.map((find) => (
            <FindCard key={find.id} find={find} names={names} />
          ))}
        </div>
      ) : (
        <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">Nothing good enough yet. Save more posts or mark some as a reference.</p>
      )}
      {kept.length > 0 && (
        <section data-ui="section" className="mt-12">
          <h2 data-ui="heading" className="font-display text-xl font-semibold">Kept</h2>
          <div data-ui="grid" className="mt-4 grid items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
            {kept.map((find) => (
              <FindCard key={find.id} find={find} names={names} />
            ))}
          </div>
        </section>
      )}
      <TasteList taste={taste} names={names} />
    </>
  );
}
