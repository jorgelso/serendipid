import type { Metadata } from "next";
import { fetchFollowerSnapshots, SerendipidApiError } from "@/lib/apiClient";
import FollowersTool from "@/components/FollowersTool";
import type { FollowerSnapshot } from "@/types/domain";

// Deliberately not linked from NavBar: reachable only by typing /followers.
export const metadata: Metadata = {
  title: "Followers — Serendipid",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function FollowersPage() {
  let snapshots: FollowerSnapshot[] = [];
  let errorMessage: string | null = null;
  try {
    snapshots = await fetchFollowerSnapshots();
  } catch (err) {
    errorMessage =
      err instanceof SerendipidApiError ? err.message : "Something went wrong loading follower snapshots.";
  }

  return (
    <div data-ui="page" className="mx-auto max-w-5xl px-5 py-8">
      <div className="mb-6">
        <h1 data-ui="page-title" className="font-display font-semibold text-3xl">Followers</h1>
        <p data-ui="page-intro" className="mt-1 text-ink-muted text-sm">
          Upload Instagram&apos;s <code>followers_1.json</code> and <code>following.json</code> exports
          each time you download them, then compare any two to see who stopped following you.
        </p>
      </div>
      {errorMessage ? (
        <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
          {errorMessage}
        </div>
      ) : (
        <FollowersTool initialSnapshots={snapshots} />
      )}
    </div>
  );
}
