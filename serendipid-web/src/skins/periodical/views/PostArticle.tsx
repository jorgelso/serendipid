"use client";

import { useState } from "react";
import AddToBoardMenu from "@/components/AddToBoardMenu";
import AnalysisDetails from "@/components/AnalysisDetails";
import { CategoryBadges, LanguageBadges, TagChips } from "@/components/Chips";
import DeletePostButton from "@/components/DeletePostButton";
import EditPostForm from "@/components/EditPostForm";
import ImportanceEditor from "@/components/ImportanceEditor";
import MediaViewer from "@/components/MediaViewer";
import RatingControls from "@/components/RatingControls";
import ReviewActions from "@/components/ReviewActions";
import { useQualifyingView } from "@/lib/useQualifyingView";
import type { ClientPost } from "@/types/domain";
import { dayName, issueOf } from "../issue";
import { fit, headline } from "../title";

// What is left of the markdown in a cleaned summary: "Main theme:** ". Such a
// label starts a paragraph of its own and is set as a run-in heading.
const LABEL = /(^|[.!?…"”')]\s+)([A-Z][^.:*!?]{2,48}):\*\*\s*/g;
const CUT = "\u0001";

function parts(text: string): { label?: string; text: string }[] {
  return paragraphs(text.replace(LABEL, (_, before: string, label: string) => `${before}\n${label}${CUT}`)).map((part) => {
    const [first, rest] = part.split(CUT);
    return rest === undefined ? { text: first } : { label: first, text: rest };
  });
}

const paragraphs = (text: string) =>
  text
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);

/** One save as an article: the plate stays beside the words, and what the
 * owner can do with it is in the margin. `children` is its place in Creativity. */
export default function PostArticle({ initialPost, feature, children }: { initialPost: ClientPost; feature: boolean; children: React.ReactNode }) {
  const [post, setPost] = useState(initialPost);
  const [editing, setEditing] = useState(false);
  const { onVideoTimeUpdate } = useQualifyingView(post);
  const { head, deck } = headline(post.title);
  const saved = dayName(post.date_saved);
  const posted = dayName(post.post_date);
  const summary = parts(post.summary ?? "");
  const change = (edits: Partial<ClientPost>) => setPost((before) => ({ ...before, ...edits }));

  return (
    <article className="per-art" data-feature={feature ? "true" : undefined}>
      <div className="per-art-plate">
        <MediaViewer post={post} onVideoTimeUpdate={onVideoTimeUpdate} heightClass="per-stage" />
      </div>

      <header className="per-art-head">
        <p className="per-kicker">
          {saved ? `Saved on ${saved}, in No. ${issueOf(new Date(post.date_saved!)).no}` : "The day it was saved was not kept"}
          {posted && `. Posted on ${posted}`}
        </p>
        <h1 className={feature ? "per-poster" : "per-display"} style={fit(head, feature ? 0.42 : 0.3, feature ? "poster" : "display")}>
          {head}
        </h1>
        {deck && <p className="per-deck">{deck}</p>}
        <div className="per-byline">
          <a href={post.url} target="_blank" rel="noreferrer">
            @{post.username}
          </a>
          {!editing && (
            <div data-ui="post-actions">
              <button data-ui="button" data-variant="quiet" type="button" onClick={() => setEditing(true)}>
                Edit
              </button>
              <AddToBoardMenu shortcode={post.shortcode} />
              <DeletePostButton shortcode={post.shortcode} title={post.title} variant="button" />
            </div>
          )}
        </div>
      </header>

      <div className="per-art-text">
        {editing ? (
          <EditPostForm
            post={post}
            onCancel={() => setEditing(false)}
            onSaved={(edits) => {
              change(edits);
              setEditing(false);
            }}
          />
        ) : (
          <>
            {summary.map(({ label, text }, i) => (
              <p key={i} className={i === 0 && !label && text.length > 160 && /^\p{L}/u.test(text) ? "per-drop" : undefined}>
                {label && <b>{label}. </b>}
                {text}
              </p>
            ))}
            {post.caption && (
              <section className="per-caption">
                <h2>@{post.username} wrote</h2>
                {paragraphs(post.caption).map((text, i) => (
                  <p key={i}>{text}</p>
                ))}
              </section>
            )}
          </>
        )}
        <AnalysisDetails post={post} />
        {post.needs_review && <ReviewActions shortcode={post.shortcode} analysisVersion={post.analysis_version} />}
      </div>

      <aside className="per-art-notes" aria-label="Your marks and where it is filed">
        <RatingControls
          shortcode={post.shortcode}
          enjoymentRating={post.enjoyment_rating}
          perceivedImportanceRating={post.perceived_importance_rating}
          onSaved={change}
        />
        <div className="per-note">
          <ImportanceEditor post={post} onSaved={change} />
        </div>
        {(post.category.length > 0 || post.language.length > 0) && (
          <div className="per-note">
            <h2>Filed under</h2>
            <CategoryBadges category={post.category} />{post.category.length > 0 && post.language.length > 0 && ". "}<LanguageBadges language={post.language} />
          </div>
        )}
        {post.tags.length > 0 && (
          <div className="per-note">
            <h2>Tags</h2>
            <TagChips tags={post.tags} />
          </div>
        )}
        {children}
      </aside>
    </article>
  );
}
