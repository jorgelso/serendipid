import InfiniteFeed from "@/components/InfiniteFeed";
import type { HomeViewProps } from "../../types";
import Tonight from "./Tonight";

/** The picks with one of them lit, kept low enough that the newest saves start
 * on the first screen. */
export default function Home({ feed, errorMessage, pageSize }: HomeViewProps) {
  return (
    <div data-ui="page" className="scr-home">
      <Tonight />
      <div className="scr-newest">
        <h1>Your feed</h1>
        {feed && <p>{feed.total.toLocaleString("en")} saves, the newest first</p>}
      </div>
      {errorMessage && <div data-ui="notice" data-tone="danger">{errorMessage}</div>}
      {feed && <InfiniteFeed key={feed.fetchedAt ?? "initial"} initialPosts={feed.posts} total={feed.total} pageSize={pageSize} />}
    </div>
  );
}
