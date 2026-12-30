"use client";

import { useState } from "react";
import AddToBoardMenu from "@/components/AddToBoardMenu";
import AnalysisDetails from "@/components/AnalysisDetails";
import DeletePostButton from "@/components/DeletePostButton";
import EditPostForm from "@/components/EditPostForm";
import ImportanceEditor from "@/components/ImportanceEditor";
import RatingControls from "@/components/RatingControls";
import ReviewActions from "@/components/ReviewActions";
import { clock } from "@/lib/creativeLabels";
import { useQualifyingView } from "@/lib/useQualifyingView";
import type { ClientPost } from "@/types/domain";
import { longDate } from "./dates";
import Player from "./Player";
import Title from "./Title";

function Credit({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt> <dd>{children}</dd>
    </div>
  );
}

/** One save on the screen: the window at the left stays while its page is read.
 * `children` is what the server adds after the post's own text. */
export default function PostRoom({ initialPost, children }: { initialPost: ClientPost; children: React.ReactNode }) {
  const [post, setPost] = useState(initialPost);
  const [editing, setEditing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const { onVideoTimeUpdate } = useQualifyingView(post);

  const posted = longDate(post.post_date);
  const saved = longDate(post.date_saved);
  const title = post.title || "Untitled reel";

  return (
    <article data-ui="post-detail" className="scr-room">
      <div className="scr-booth">
        <Player post={post} onVideoTimeUpdate={onVideoTimeUpdate} onDuration={setSeconds} />
      </div>

      <div className="scr-sheet-text">
        <h1 data-ui="post-title" className="scr-title" data-long={title.length > 56 || undefined}>
          <Title text={title} />
        </h1>
        <dl className="scr-billing">
          <Credit label="by">
            <a href={post.url} target="_blank" rel="noreferrer" title="Open the original">
              {post.username}
            </a>
          </Credit>
          {posted && <Credit label="posted">{posted}</Credit>}
          {saved && <Credit label="saved">{saved}</Credit>}
          {seconds > 0 && <Credit label="length">{clock(seconds)}</Credit>}
          {post.category.length > 0 && <Credit label="filed under">{[...new Set(post.category)].join(", ")}</Credit>}
          {post.language.length > 0 && <Credit label="spoken in">{[...new Set(post.language)].join(", ")}</Credit>}
        </dl>

        <RatingControls
          shortcode={post.shortcode}
          enjoymentRating={post.enjoyment_rating}
          perceivedImportanceRating={post.perceived_importance_rating}
          onSaved={(edits) => setPost((prev) => ({ ...prev, ...edits }))}
        />
        {!editing && (
          <div data-ui="post-actions" className="scr-acts">
            <button data-ui="button" data-variant="secondary" type="button" onClick={() => setEditing(true)}>
              Edit
            </button>
            <AddToBoardMenu shortcode={post.shortcode} />
            <ImportanceEditor post={post} onSaved={(fields) => setPost((prev) => ({ ...prev, ...fields }))} />
            <DeletePostButton shortcode={post.shortcode} title={post.title} variant="button" />
          </div>
        )}

        {editing ? (
          <EditPostForm
            post={post}
            onCancel={() => setEditing(false)}
            onSaved={(edits) => {
              setPost((prev) => ({ ...prev, ...edits }));
              setEditing(false);
            }}
          />
        ) : (
          <>
            {post.summary && (
              <section className="scr-part">
                <h2>Summary</h2>
                <p data-ui="post-summary">{post.summary}</p>
              </section>
            )}
            {post.caption && (
              <section className="scr-part">
                <h2>Caption</h2>
                <p data-ui="post-summary" className="scr-caption">{post.caption}</p>
              </section>
            )}
          </>
        )}
        <AnalysisDetails post={post} />
        {post.needs_review && <ReviewActions shortcode={post.shortcode} analysisVersion={post.analysis_version} />}
        {children}
      </div>
    </article>
  );
}
