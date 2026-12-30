import Link from "next/link";
import { notFound } from "next/navigation";
import { GroupCard, IdeaCard, manualHref, PairRow, PostRef } from "@/components/ManualLinks";
import { fetchManualOverview, SerendipidApiError } from "@/lib/apiClient";
import { craftLabel, ROLE_LABELS } from "@/lib/creativeLabels";
import { shortcodesIn } from "@/lib/manual";
import { loadPostNames } from "@/lib/postNames";
import type { ManualOverview } from "@/types/domain";

const VIEWS = { posts: "Posts", research: "How it was made", ideas: "Ideas", links: "Links between posts" } as const;
type View = keyof typeof VIEWS;

export default async function ManualPage(props: PageProps<"/creativity/manual">) {
  const { view: asked } = await props.searchParams;
  const view: View = typeof asked === "string" && asked in VIEWS ? (asked as View) : "posts";

  let data: ManualOverview | null;
  try {
    data = await fetchManualOverview();
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading these results."}
      </div>
    );
  }
  if (!data) notFound();

  const { posts, ideas, pairs, groups, checks } = data;
  const sentences = new Map(posts.map((post) => [post.shortcode, post.one_line]));
  const names = await loadPostNames([...sentences.keys(), ...shortcodesIn(data)], sentences);
  const researched = posts.filter((post) => post.researched);
  const starts = [...new Set(ideas.map((idea) => idea.start))];
  const checked = Object.values(checks).reduce((sum, n) => sum + n, 0);
  const counts: Record<View, number> = {
    posts: posts.length,
    research: researched.length,
    ideas: ideas.length,
    links: pairs.length + groups.length,
  };

  return (
    <>
      <h2 data-ui="heading" className="font-display text-2xl font-semibold">Analysed by hand</h2>
      <p data-ui="page-intro" className="mt-2 max-w-prose text-sm text-ink-muted">
        AI agents made these results before the app could, as a trial of what this section should do. They are kept apart from the
        Library and never change.
        {checked > 0 &&
          ` A second model compared ${checked} statements with the pictures: ${checks.correct ?? 0} were right, ${checks.partly ?? 0} partly right, ${checks.wrong ?? 0} wrong, and ${checks.cannot_tell ?? 0} could not be settled.`}
      </p>
      <nav data-ui="tabs" aria-label="Results" className="-mx-5 mt-5 mb-6 flex gap-1.5 overflow-x-auto px-5 sm:mx-0 sm:flex-wrap sm:px-0">
        {(Object.keys(VIEWS) as View[]).map((key) => (
          <Link data-ui="tab"
            key={key}
            href={`/creativity/manual?view=${key}`}
            scroll={false}
            aria-current={key === view ? "true" : undefined}
            className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors ${
              key === view ? "bg-ink text-bg" : "bg-surface-2 text-ink-muted hover:text-ink"
            }`}
          >
            {VIEWS[key]}
            <span className="ml-1.5 font-normal">{counts[key]}</span>
          </Link>
        ))}
      </nav>

      {(view === "posts" || view === "research") && (
        <ul className="grid gap-x-8 sm:grid-cols-2">
          {(view === "posts" ? posts : researched).map((post) => (
            <li data-ui="row" key={post.shortcode} className="border-b border-line">
              <Link href={manualHref(post.shortcode)} className="group flex gap-3 py-3">
                {names.get(post.shortcode)?.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img data-ui="thumb"
                    src={names.get(post.shortcode)!.thumbnail!}
                    alt=""
                    loading="lazy"
                    className="h-20 w-16 shrink-0 rounded-lg object-cover"
                  />
                )}
                <span className="min-w-0">
                  <span className="line-clamp-3 text-sm leading-snug group-hover:text-coral-ink">{post.one_line}</span>
                  <span className="mt-1 block text-xs text-ink-muted">
                    <span className="font-bold">{ROLE_LABELS[post.role]}</span>, {post.disciplines.map(craftLabel).join(", ")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {view === "ideas" &&
        starts.map((start) => (
          <section data-ui="section" key={start} className="mb-10">
            <h3 data-ui="heading" className="mb-3 flex flex-wrap items-center gap-2 text-sm font-bold">
              Starting from <PostRef shortcode={start} names={names} />
            </h3>
            <div data-ui="grid" className="grid items-start gap-4 lg:grid-cols-3">
              {ideas
                .filter((idea) => idea.start === start)
                .map((idea) => (
                  <IdeaCard key={idea.id} idea={idea} names={names} />
                ))}
            </div>
          </section>
        ))}

      {view === "links" && (
        <>
          <h3 data-ui="heading" className="font-display text-xl font-semibold">A tutorial for a finished work</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {pairs
              .filter((pair) => pair.kind === "tutorial_for")
              .map((pair) => (
                <PairRow key={`${pair.start}${pair.other}`} pair={pair} names={names} />
              ))}
          </ul>
          <h3 data-ui="heading" className="mt-10 font-display text-xl font-semibold">Groups worked out for one project</h3>
          <p className="mt-1 mb-4 text-sm text-ink-muted">With the ones that were turned down, and why. You did not judge these.</p>
          <div data-ui="grid" className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map((group) => (
              <GroupCard key={group.id} group={group} names={names} />
            ))}
          </div>
          <h3 data-ui="heading" className="mt-10 font-display text-xl font-semibold">What a second post adds to an idea</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {pairs
              .filter((pair) => pair.kind === "idea_partner")
              .map((pair) => (
                <PairRow key={`${pair.start}${pair.other}${pair.need}`} pair={pair} names={names} />
              ))}
          </ul>
        </>
      )}
    </>
  );
}
