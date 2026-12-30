"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { isWishBarHidden } from "@/components/WishBar";
import { creativeHref } from "@/lib/creativeLabels";
import { MAX_CHOSEN, setWish, useWish } from "@/lib/useWish";
import type { ClientPost } from "@/types/domain";
import { useBodyClass } from "../lib/sheet";
import { splitTitle } from "../lib/words";

/** What the tray shows of a chosen post. */
export interface Chosen {
  title: string;
  thumb: string | null;
}

/** The posts chosen for an idea, in their order, on one thread at the foot of
 * the page. `open` shows it with nothing in it yet. */
export function Tray({ of, open = false, onPoint }: { of: (id: string) => Chosen | undefined; open?: boolean; onPoint?: (id: string | null) => void }) {
  const { wish, toggle } = useWish();
  const n = wish.posts.length;
  const shown = open || n > 0;
  useBodyClass("atl-has-tray", shown);
  if (!shown) return null;
  return (
    <footer className="atl-tray-bar" aria-label="Posts chosen for an idea">
      <p className="atl-tray-name">
        <span>for an idea</span>
        <span className="atl-tray-count">
          {n} of {MAX_CHOSEN} chosen
        </span>
      </p>
      <ol className="atl-tray">
        {wish.posts.map(({ shortcode }, i) => {
          const post = of(shortcode);
          return (
            <li key={shortcode} title={post?.title} onMouseEnter={() => onPoint?.(shortcode)} onMouseLeave={() => onPoint?.(null)}>
              <Link href={creativeHref(shortcode)} className="atl-tray-pic" aria-label={`${i + 1}: ${post?.title ?? "a chosen post"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {post?.thumb && <img src={post.thumb} alt="" />}
              </Link>
              <span className="atl-tray-k atl-numeral">{i + 1}</span>
              <button type="button" className="atl-tray-x" aria-label={`Take out ${post?.title ?? "this post"}`} onClick={() => toggle(shortcode)}>
                out
              </button>
            </li>
          );
        })}
        {Array.from({ length: MAX_CHOSEN - n }, (_, i) => (
          <li key={i} className="is-empty" aria-hidden>
            <span className="atl-tray-pic" />
            <span className="atl-tray-k atl-numeral">{n + i + 1}</span>
          </li>
        ))}
      </ol>
      <div className="atl-tray-acts">
        {n > 0 ? (
          <>
            <span className="atl-tray-why">{n === 1 ? "feeds" : "feed"}</span>
            <Link className="atl-act atl-tray-go" href="/creativity/make">
              make ideas from {n === 1 ? "this one" : `these ${n}`}
            </Link>
            <button type="button" className="atl-word-btn is-quiet" onClick={() => setWish({ ...wish, posts: [] })}>
              clear
            </button>
          </>
        ) : (
          <span className="atl-tray-hint">Click a print to choose it.</span>
        )}
      </div>
    </footer>
  );
}

/** The tray on the other pages of Creativity, which do not know every post:
 * it asks for the ones that were chosen. The Library draws its own. */
export default function SectionTray() {
  const pathname = usePathname();
  const { wish } = useWish();
  const [posts, setPosts] = useState<Map<string, Chosen>>(new Map());
  const hidden = pathname === "/creativity" || isWishBarHidden(pathname);
  const missing = hidden ? "" : wish.posts.map((post) => post.shortcode).filter((id) => !posts.has(id)).join(",");

  useEffect(() => {
    if (!missing) return;
    const stop = new AbortController();
    fetch(`/api/posts?shortcodes=${encodeURIComponent(missing)}`, { signal: stop.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { posts: ClientPost[] } | null) => {
        if (data) setPosts((before) => new Map([...before, ...data.posts.map((post): [string, Chosen] => [post.shortcode, { title: splitTitle(post.title).head, thumb: post.thumbnail }])]));
      })
      .catch(() => {});
    return () => stop.abort();
  }, [missing]);

  return hidden ? null : <Tray of={(id) => posts.get(id)} />;
}
