"use client";

import Link from "next/link";
import { useState } from "react";
import type { ClientPost, ImportanceFields } from "@/types/domain";
import { isMissingVideo } from "@/lib/media";
import { useChangelog } from "@/lib/useChangelog";
import { usePostOpening } from "@/skins/PostOpenContext";
import {
  CategoryBadge,
  CategoryBadges,
  EloquentBadge,
  LanguageBadges,
  MissingVideoBadge,
  TagChips,
  VersionBehindBadge,
} from "./Chips";
import VersionChangelogBadge from "./VersionChangelogBadge";
import AnalysisDetails from "./AnalysisDetails";
import ReviewActions from "./ReviewActions";
import PostModal from "./PostModal";
import DeletePostButton from "./DeletePostButton";
import AddToBoardMenu from "./AddToBoardMenu";
import ImportanceEditor from "./ImportanceEditor";
import EloquenceReviewButtons from "./EloquenceReviewButtons";

interface PostCardProps {
  post: ClientPost & { similarity?: number };
  // Forwarded to ReviewActions — see its doc comment. Every caller outside
  // the /versions page omits this and keeps the existing full-reanalysis
  // behavior.
  rescanMode?: "full" | "cheap";
  // Multi-select support for /eloquent's "mark as not eloquent" toolbar
  // (EloquentFeed.tsx). Every other caller omits these and gets the
  // existing unselectable card unchanged.
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  // Per-card Approve/Reject/Ignore review on /eloquent (EloquenceReviewButtons) —
  // only rendered while the post is eloquent and not yet approved. Reject
  // and Ignore collapse the card in place; all of them notify the caller so it can keep
  // "Load more" offsets honest (see InfiniteFeed's removedCount).
  eloquenceReview?: {
    onApproved: (shortcode: string) => void;
    onRejected: (shortcode: string) => void;
    onIgnored: (shortcode: string) => void;
  };
  // Extra controls at the bottom of the card (the admin panel's scan/reject
  // choice in EloquenceCandidatePicker.tsx).
  footer?: React.ReactNode;
}

export default function PostCard({
  post: initialPost,
  rescanMode,
  selectable,
  selected,
  onToggleSelect,
  eloquenceReview,
  footer,
}: PostCardProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const opensPage = usePostOpening() === "page";
  const [reviewed, setReviewed] = useState<"approved" | "removed" | null>(null);
  // An importance edit made on this card, until the list hands down a post
  // that was updated since.
  const [importanceEdit, setImportanceEdit] = useState<{ base: ClientPost; fields: ImportanceFields } | null>(null);
  const post =
    importanceEdit && importanceEdit.base.updated_at === initialPost.updated_at
      ? { ...initialPost, ...importanceEdit.fields }
      : initialPost;
  const missingVideo = isMissingVideo(post);
  const changelog = useChangelog();

  // Rejected or ignored from /eloquent's review: the post is no longer eloquent, so it
  // leaves the list right here rather than lingering until a reload.
  if (reviewed === "removed") return null;

  const showEloquenceReview =
    !!eloquenceReview && post.is_eloquent === 1 && post.eloquence_reviewed !== 1 && reviewed !== "approved";

  const importanceStar = (
    <ImportanceEditor post={post} onSaved={(fields) => setImportanceEdit({ base: initialPost, fields })} />
  );

  const picture = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={post.thumbnail ?? undefined} alt="" className="w-full block" loading="lazy" />
      <div className="absolute inset-0 bg-ink/0 group-hover/thumb:bg-ink/20 transition-colors flex items-center justify-center">
        <span className="opacity-0 group-hover/thumb:opacity-100 transition-opacity text-bg text-3xl drop-shadow">
          <span data-ui="glyph" data-glyph="play" aria-hidden="true">▶</span>
        </span>
      </div>
    </>
  );

  return (
    <article data-ui="post-card"
      className={`self-start rounded-3xl bg-surface border overflow-hidden shadow-[0_10px_24px_-16px_rgba(0,0,0,0.35)] transition-transform duration-200 hover:-translate-y-1 hover:rotate-[-0.3deg] ${
        selected ? "border-ink ring-2 ring-ink" : "border-line"
      }`}
    >
      {post.thumbnail && (
        <div data-ui="post-thumb" className="relative w-full group/thumb">
          {/* Only wraps the image itself — the version badges below include
             a real <button> (the "?"), and a <button> can't validly nest
             inside another <button> (React/Next would warn on hydration and
             browsers reparent it when parsing SSR'd HTML). The overlay badges
             are positioned as siblings instead, with pointer-events-none
             where there's nothing interactive so a click still reaches this
             button and opens the post. */}
          {opensPage ? (
            <Link
              href={`/post/${post.shortcode}`}
              prefetch={false}
              className="relative w-full block cursor-pointer"
              aria-label={post.title ? `Open ${post.title}` : "Open post"}
            >
              {picture}
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="relative w-full block cursor-pointer"
              aria-label="Open post"
            >
              {picture}
            </button>
          )}

          <div data-ui="post-badges" className="absolute top-3 left-3 pointer-events-none">
            <CategoryBadge category={post.category} />
          </div>
          <div data-ui="post-badges" className="absolute bottom-3 left-3 flex flex-col items-start gap-1.5 pointer-events-none">
            {importanceStar}
            {post.is_eloquent === 1 && <EloquentBadge isTutorial={post.is_tutorial} />}
          </div>
          <div data-ui="post-badges" className="absolute top-3 right-3 flex flex-col items-end gap-1.5 pointer-events-none">
            {post.shelf_label && (
              <span data-ui="chip" data-kind="category" className="bg-ink text-bg font-display text-[13px] font-semibold px-3 py-1 rounded-full">
                {post.shelf_label}
              </span>
            )}
            {typeof post.similarity === "number" && (
              <span data-ui="chip" data-kind="score" className="bg-ink/70 text-bg text-[11px] font-bold px-2.5 py-1 rounded-full backdrop-blur-sm">
                {(post.similarity * 100).toFixed(0)}% match
              </span>
            )}
            {missingVideo && <MissingVideoBadge />}
          </div>
          {post.needs_review && (
            <div data-ui="post-badges" className="absolute bottom-3 right-3 flex items-center gap-1 pointer-events-none">
              <VersionBehindBadge analysisVersion={post.analysis_version} changelog={changelog} />
              <div className="pointer-events-auto">
                <VersionChangelogBadge analysisVersion={post.analysis_version} />
              </div>
            </div>
          )}
        </div>
      )}

      <div data-ui="post-body" className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            {selectable && (
              <input data-ui="check"
                type="checkbox"
                checked={!!selected}
                onChange={onToggleSelect}
                aria-label={selected ? "Deselect post" : "Select post"}
                className="mt-1.5 h-4 w-4 shrink-0 accent-ink cursor-pointer"
              />
            )}
            <h3 data-ui="post-title" className="font-display font-semibold text-[15px] leading-snug">
              {post.title || "Untitled reel"}
            </h3>
          </div>
          <DeletePostButton shortcode={post.shortcode} title={post.title} />
        </div>

        <div data-ui="post-meta" className="mt-1 flex items-center justify-between gap-2">
          <a
            href={post.url}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-ink-muted hover:text-coral-ink transition-colors"
          >
            @{post.username}
          </a>
          <div className="flex items-center gap-2">
            {!post.thumbnail && importanceStar}
            <AddToBoardMenu shortcode={post.shortcode} />
          </div>
        </div>

        {(post.category.length > 1 || post.language.length > 0) && (
          <div data-ui="post-tags" className="mt-2 flex flex-wrap items-center gap-1.5">
            {post.category.length > 1 && <CategoryBadges category={post.category} />}
            <LanguageBadges language={post.language} />
          </div>
        )}

        {post.summary && (
          <p data-ui="post-summary" className="mt-2 text-[13px] leading-relaxed text-ink-muted line-clamp-3">
            {post.summary}
          </p>
        )}

        <div data-ui="post-tags" className="mt-3">
          <TagChips tags={post.tags} limit={6} />
        </div>

        <AnalysisDetails post={post} />

        {post.needs_review && (
          <ReviewActions
            shortcode={post.shortcode}
            analysisVersion={post.analysis_version}
            rescanMode={rescanMode}
          />
        )}

        {showEloquenceReview && (
          <EloquenceReviewButtons
            shortcode={post.shortcode}
            onApproved={() => {
              setReviewed("approved");
              eloquenceReview!.onApproved(post.shortcode);
            }}
            onRejected={() => {
              setReviewed("removed");
              eloquenceReview!.onRejected(post.shortcode);
            }}
            onIgnored={() => {
              setReviewed("removed");
              eloquenceReview!.onIgnored(post.shortcode);
            }}
          />
        )}

        {footer}
      </div>

      {modalOpen && <PostModal post={post} onClose={() => setModalOpen(false)} />}
    </article>
  );
}
