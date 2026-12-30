import Link from "next/link";
import { fetchCreativePost } from "@/lib/apiClient";
import { creativeHref } from "@/lib/creativeLabels";
import AddToLibraryButton from "./AddToLibraryButton";
import ReferenceButton from "./ReferenceButton";

/** On a post's own page: its place in the Creativity Library, or a way to put
 * it there. Shows nothing when the backend cannot say. */
export default async function CreativityPanel({ shortcode }: { shortcode: string }) {
  const post = await fetchCreativePost(shortcode).catch(() => null);
  if (!post) return null;
  return (
    <div className="mt-6 space-y-3">
      {post.in_scope ? (
        <Link data-ui="panel" href={creativeHref(shortcode)} className="block rounded-2xl bg-surface-2 px-4 py-3 text-sm hover:text-coral-ink">
          <span className="font-bold">In your Creativity Library.</span>{" "}
          {post.record ? "See what makes it work and how to get this look." : "Not analysed yet."}
        </Link>
      ) : (
        <AddToLibraryButton shortcode={shortcode} />
      )}
      <ReferenceButton shortcode={shortcode} initial={post.reference} />
    </div>
  );
}
