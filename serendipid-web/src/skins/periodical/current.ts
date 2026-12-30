// Server only. The issue the magazine is on: the latest week with a save in it.
import { cache } from "react";
import { cookies } from "next/headers";
import { getExport } from "@/lib/cache";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import type { Post } from "@/types/domain";
import { issueOf, sameIssue, savedOn, type Issue } from "./issue";

export interface CurrentIssue {
  issue: Issue;
  /** Its saves, newest first. */
  posts: Post[];
}

export const currentIssue = cache(async (): Promise<CurrentIssue> => {
  const now = new Date();
  const today = { issue: issueOf(now), posts: [] };
  // The sign-in page has no session: nothing about the collection is read for it.
  if (!verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value)) return today;
  try {
    const { posts } = await getExport();
    const dated = posts
      .filter((post) => !post.is_hidden && !post.is_sensitive)
      .map((post) => ({ post, at: savedOn(post) }))
      .filter((entry): entry is { post: Post; at: Date } => entry.at !== null && entry.at <= now)
      .sort((a, b) => b.at.getTime() - a.at.getTime());
    if (!dated.length) return today;
    const issue = issueOf(dated[0].at);
    const count = dated.findIndex((entry) => !sameIssue(issueOf(entry.at), issue));
    return { issue, posts: dated.slice(0, count < 0 ? dated.length : count).map((entry) => entry.post) };
  } catch {
    return today;
  }
});
