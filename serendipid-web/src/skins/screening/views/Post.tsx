import CreativityPanel from "@/components/CreativityPanel";
import MasonryGrid from "@/components/MasonryGrid";
import PostCard from "@/components/PostCard";
import type { PostViewProps } from "../../types";
import PostRoom from "./PostRoom";

export default function Post({ post, related }: PostViewProps) {
  return (
    <div data-ui="page">
      <PostRoom key={post.shortcode} initialPost={post}>
        <CreativityPanel shortcode={post.shortcode} />
      </PostRoom>
      {related.length > 0 && (
        <section data-ui="section" className="scr-after">
          <h2 data-ui="heading">Related</h2>
          <MasonryGrid>
            {related.map((other) => (
              <PostCard key={other.shortcode} post={other} />
            ))}
          </MasonryGrid>
        </section>
      )}
    </div>
  );
}
