import Link from "next/link";
import { notFound } from "next/navigation";
import CreativeIdeaCard from "@/components/CreativeIdeaCard";
import IdeaActions from "@/components/IdeaActions";
import { PostRef } from "@/components/ManualLinks";
import RoundControls from "@/components/RoundControls";
import { fetchCreativeRound, SerendipidApiError } from "@/lib/apiClient";
import { creativeHref } from "@/lib/creativeLabels";
import { loadLibraryNames, postsOfIdea, type PostNames } from "@/lib/postNames";
import type { CreativeRound } from "@/types/domain";

export default async function RoundPage(props: PageProps<"/creativity/make/[id]">) {
  const id = Number((await props.params).id);
  if (!Number.isInteger(id)) notFound();

  let round: CreativeRound;
  let names: PostNames;
  try {
    round = await fetchCreativeRound(id);
    names = await loadLibraryNames([...round.request.posts.map((post) => post.shortcode), ...round.ideas.flatMap(postsOfIdea)]);
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) notFound();
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading these ideas."}
      </div>
    );
  }

  const { posts, brief, limit, change } = round.request;
  return (
    <>
      <Link href="/creativity/make" className="text-sm font-bold text-coral-ink">
        All ideas
      </Link>
      <div className="mt-3 max-w-2xl text-sm leading-relaxed">
        {change && (
          <p>
            <span className="font-bold">Asked to change</span> “{change.title}”: {change.text}{" "}
            <Link href={`/creativity/make/${change.round}`} className="font-bold text-coral-ink">
              See the original
            </Link>
          </p>
        )}
        {!change && brief && (
          <p>
            <span className="font-bold">To make:</span> {brief}
          </p>
        )}
        {!change && limit && (
          <p>
            <span className="font-bold">Limit:</span> {limit}
          </p>
        )}
        {posts.length > 0 && (
          <ul className="mt-3 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
            {posts.map(({ shortcode, want }) => (
              <li key={shortcode}>
                <PostRef shortcode={shortcode} names={names} href={creativeHref(shortcode)} />
                {want && <span className="mt-0.5 block pl-11 text-xs">From it: {want}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <RoundControls round={round} />
      {round.ideas.length > 0 && (
        <div data-ui="grid" className={`mt-6 grid gap-5 ${round.ideas.length > 1 ? "lg:grid-cols-3" : "max-w-2xl"}`}>
          {round.ideas.map((idea, i) => (
            <CreativeIdeaCard key={idea.title} idea={idea} names={names}>
              <IdeaActions round={round.id} idea={i} projectId={idea.project_id} />
            </CreativeIdeaCard>
          ))}
        </div>
      )}
    </>
  );
}
