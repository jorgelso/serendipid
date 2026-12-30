"use client";

import Link from "next/link";
import { useState } from "react";
import AddToBoardMenu from "@/components/AddToBoardMenu";
import { CategoryBadges, LanguageBadges } from "@/components/Chips";
import PostModal from "@/components/PostModal";
import { RECOMMENDATION_STRATEGIES, useRecommendations } from "@/components/RecommendationsRail";
import type { ClientPost } from "@/types/domain";
import { roman } from "../roman";
import Title from "./Title";

/** The picks of the recommender as a programme: one of them lit, the rest waiting. */
export default function Tonight() {
  const { strategy, setStrategy, posts, reasons, coldStart, error, loading } = useRecommendations();
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState<ClientPost | null>(null);
  const lit = posts.find((post) => post.shortcode === chosen) ?? posts[0];

  return (
    <section data-ui="section" className="scr-tonight" aria-labelledby="scr-tonight-h">
      <header>
        <h2 id="scr-tonight-h">Recommended for you</h2>
        <div data-ui="filters" className="flex flex-wrap" role="group" aria-label="How they are chosen">
          {RECOMMENDATION_STRATEGIES.map((s) => (
            <button key={s.value} data-ui="filter" type="button" aria-pressed={strategy === s.value} onClick={() => setStrategy(s.value)}>
              {s.label}
            </button>
          ))}
        </div>
        {coldStart && !loading && (
          <p data-ui="notice" data-tone="info">
            Not enough activity yet: these are your most important recent posts. Search, view, and rate a few posts to get
            real recommendations.
          </p>
        )}
        {error && <p data-ui="notice" data-tone="danger">{error}</p>}
      </header>

      {!lit ? (
        <div className="scr-tonight-wait" role="status">
          {loading ? "Loading recommendations…" : !error && "Nothing to recommend yet."}
        </div>
      ) : (
        <div className="scr-tonight-room" data-loading={loading || undefined} aria-busy={loading}>
          <button type="button" className="scr-window" onClick={() => setOpen(lit)} aria-label={`Open ${lit.title || "the post"}`}>
            {lit.thumbnail && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img key={`g${lit.shortcode}`} className="scr-glow" src={lit.thumbnail} alt="" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="scr-picture" src={lit.thumbnail} alt="" />
              </>
            )}
          </button>

          <div className="scr-lit">
            <h3 className="scr-title" data-long={(lit.title?.length ?? 0) > 56 || undefined}>
              <button type="button" onClick={() => setOpen(lit)}>
                <Title text={lit.title || "Untitled reel"} />
              </button>
            </h3>
            {!coldStart && reasons[lit.shortcode] && <p className="scr-why">{reasons[lit.shortcode]}</p>}
            {lit.summary && <p className="scr-gist">{lit.summary}</p>}
            <p className="scr-facts">
              <a href={lit.url} target="_blank" rel="noreferrer">@{lit.username}</a>
              <CategoryBadges category={lit.category} />
              <LanguageBadges language={lit.language} />
            </p>
            <div className="scr-acts">
              <button data-ui="button" data-variant="primary" type="button" onClick={() => setOpen(lit)}>
                Open
              </button>
              <Link data-ui="button" data-variant="quiet" href={`/post/${encodeURIComponent(lit.shortcode)}`}>
                Its own page
              </Link>
              <AddToBoardMenu shortcode={lit.shortcode} />
            </div>
          </div>

          <ol className="scr-programme">
            {posts.map((post, i) => (
              <li key={post.shortcode}>
                <button
                  type="button"
                  aria-current={post === lit ? "true" : undefined}
                  title={reasons[post.shortcode]}
                  onClick={() => (post === lit ? setOpen(post) : setChosen(post.shortcode))}
                >
                  <b aria-hidden="true">{roman(i + 1)}</b>
                  {post.thumbnail && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={post.thumbnail} alt="" loading="lazy" />
                  )}
                  <span>{post.title || "Untitled reel"}</span>
                  <i>@{post.username}</i>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
      {open && <PostModal post={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
