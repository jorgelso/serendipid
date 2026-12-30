"use client";

import Link from "next/link";
import { useState } from "react";
import type { Audience, OutfitPhoto } from "@/types/personal";

const WORN_BY: Record<Audience, string> = { men: "a woman", women: "a man" };
const CHIP = "mb-1 block w-fit max-w-full rounded-lg px-1.5 py-0.5 text-[11px] font-bold";

/** The real pictures of one outfit, one at a time: photos found on the web and
 * frames of the owner's saved posts, each one judged by a research session to
 * show the outfit or something close. The note says what differs. */
export default function OutfitPhotos({ outfitId, title, audience, photos }: { outfitId: string; title: string; audience: Audience; photos: OutfitPhoto[] }) {
  const [index, setIndex] = useState(0);
  const photo = photos[Math.min(index, photos.length - 1)];
  const src = `/api/personal/outfit-photos/${outfitId}/${photo.file}`;
  const step = (by: number) => setIndex((index + by + photos.length) % photos.length);

  return (
    <div data-ui="media" className="flex flex-col bg-surface-2">
      <a data-ui="thumb" href={src} target="_blank" rel="noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={photo.kind === "web" ? `Photo found for the outfit: ${title}` : `Frame of a saved post that shows the outfit: ${title}`}
          loading="lazy"
          className="aspect-[2/3] w-full object-contain"
        />
      </a>
      <div className="space-y-1.5 px-3 py-2.5 text-xs leading-snug">
        {photos.length > 1 && (
          <div data-ui="media-controls" className="flex items-center justify-between">
            <button data-ui="button" data-variant="quiet" type="button" onClick={() => step(-1)} className="rounded-full px-2 py-0.5 font-bold text-ink-muted hover:text-ink" aria-label="Previous picture">
              Previous
            </button>
            <span data-ui="chip" data-kind="count" className="text-ink-muted">
              {Math.min(index, photos.length - 1) + 1} of {photos.length}
            </span>
            <button data-ui="button" data-variant="quiet" type="button" onClick={() => step(1)} className="rounded-full px-2 py-0.5 font-bold text-ink-muted hover:text-ink" aria-label="Next picture">
              Next
            </button>
          </div>
        )}
        <p>
          {photo.kind === "web" ? (
            <span data-ui="chip" data-kind="status" className={`${CHIP} bg-teal-soft text-teal-ink`}>Found on the web</span>
          ) : photo.translated ? (
            <span data-ui="chip" data-kind="status" className={`${CHIP} bg-coral-soft text-coral-ink`}>From your saved posts, worn by {WORN_BY[audience]}</span>
          ) : (
            <span data-ui="chip" data-kind="status" className={`${CHIP} bg-lavender-soft text-lavender-ink`}>From your saved posts</span>
          )}
          {photo.note}
        </p>
        <p className="text-ink-muted">
          {photo.kind === "web" && photo.source_url ? (
            <a href={photo.source_url} target="_blank" rel="noopener noreferrer" className="font-bold underline">
              {photo.site || "source"}
            </a>
          ) : photo.shortcode ? (
            <Link href={`/post/${photo.shortcode}`} className="font-bold underline">
              the saved post
            </Link>
          ) : null}
        </p>
      </div>
    </div>
  );
}
