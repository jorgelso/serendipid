import CreativityPanel from "@/components/CreativityPanel";
import MasonryGrid from "@/components/MasonryGrid";
import PostCard from "@/components/PostCard";
import type { PostViewProps } from "../../types";
import PostArticle from "./PostArticle";

export default function Post({ post, related }: PostViewProps) {
  // A save marked 5 of 5, or judged well spoken, is a feature: it is set on black.
  const feature = post.importance === 5 || post.is_eloquent === 1;
  return (
    <div className={feature ? "per-art-page per-paper-black" : "per-art-page"}>
      <PostArticle initialPost={post} feature={feature}>
        <CreativityPanel shortcode={post.shortcode} />
      </PostArticle>
      {related.length > 0 && (
        <section className="per-related">
          <h2>Related</h2>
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
