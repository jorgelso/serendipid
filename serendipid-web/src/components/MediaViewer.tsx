"use client";

import { useEffect, useRef, useState } from "react";
import type { ClientPost } from "@/types/domain";
import { classifyMedia, isMissingVideo } from "@/lib/media";
import ReanalyzeButton from "./ReanalyzeButton";

/** Where to go in the media: seconds into the first video, or a slide number
 * from 1. A new object goes there again, also to the same place. */
export interface MediaJump {
  time?: number;
  slide?: number;
}

function Carousel({
  items,
  kind,
  onVideoTimeUpdate,
  jump,
  heightClass = "max-h-[70vh]",
}: {
  items: string[];
  kind: "video" | "image";
  onVideoTimeUpdate?: (currentTime: number, duration: number) => void;
  jump?: MediaJump;
  heightClass?: string;
}) {
  const [index, setIndex] = useState(0);
  const [handledJump, setHandledJump] = useState<MediaJump>();
  const videoRef = useRef<HTMLVideoElement>(null);
  if (jump && jump !== handledJump) {
    setHandledJump(jump);
    setIndex(kind === "video" ? 0 : Math.max(0, (jump.slide ?? 1) - 1));
  }
  const src = items[Math.min(index, items.length - 1)];

  useEffect(() => {
    const video = videoRef.current;
    const time = jump?.time;
    if (!video || time === undefined) return;
    const go = () => {
      video.currentTime = time;
    };
    if (video.readyState > 0) return go();
    video.addEventListener("loadedmetadata", go, { once: true });
    return () => video.removeEventListener("loadedmetadata", go);
  }, [jump]);

  return (
    <div data-ui="media">
      <div className="rounded-2xl overflow-hidden bg-ink flex items-center justify-center">
        {kind === "video" ? (
          <video
            key={src}
            ref={videoRef}
            src={src}
            controls
            playsInline
            className={`w-full ${heightClass}`}
            onTimeUpdate={(e) =>
              onVideoTimeUpdate?.(e.currentTarget.currentTime, e.currentTarget.duration)
            }
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className={`w-full object-contain ${heightClass}`} />
        )}
      </div>
      {items.length > 1 && (
        <div data-ui="media-controls" className="mt-2 flex items-center justify-center gap-3">
          <button data-ui="button" data-variant="icon"
            onClick={() => setIndex((i) => (i - 1 + items.length) % items.length)}
            className="rounded-full border border-line px-3 py-1 text-sm font-bold hover:bg-surface-2"
            aria-label="Previous"
          >
            <span data-ui="glyph" data-glyph="caret" aria-hidden="true">‹</span>
          </button>
          <span data-ui="chip" data-kind="count" className="text-xs font-bold text-ink-muted">
            {index + 1} / {items.length}
          </span>
          <button data-ui="button" data-variant="icon"
            onClick={() => setIndex((i) => (i + 1) % items.length)}
            className="rounded-full border border-line px-3 py-1 text-sm font-bold hover:bg-surface-2"
            aria-label="Next"
          >
            <span data-ui="glyph" data-glyph="caret" aria-hidden="true">›</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function MediaViewer({
  post,
  onVideoTimeUpdate,
  jump,
  heightClass,
}: {
  post: ClientPost;
  onVideoTimeUpdate?: (currentTime: number, duration: number) => void;
  jump?: MediaJump;
  heightClass?: string;
}) {
  const { videos, images } = classifyMedia(post.media_urls);

  if (videos.length > 0) {
    return (
      <Carousel
        items={videos}
        kind="video"
        onVideoTimeUpdate={onVideoTimeUpdate}
        jump={jump}
        heightClass={heightClass}
      />
    );
  }

  if (images.length > 0) {
    return <Carousel items={images} kind="image" jump={jump} heightClass={heightClass} />;
  }

  if (isMissingVideo(post)) {
    return (
      <div data-ui="notice" data-tone="info" className="rounded-2xl bg-yellow-soft p-6 text-center">
        <p className="font-display font-semibold text-yellow-ink mb-1">Video not downloaded</p>
        <p className="text-sm text-yellow-ink/80 mb-4">
          This post was saved before local video storage — re-fetching it will download and store
          the original.
        </p>
        <div className="flex justify-center">
          <ReanalyzeButton url={post.url} label="Re-fetch video" />
        </div>
      </div>
    );
  }

  return (
    <div data-ui="notice" data-tone="empty" className="rounded-2xl bg-surface-2 p-6 text-center">
      <p className="text-sm text-ink-muted mb-3">
        No local copy is stored for this kind of post.
      </p>
      <a
        href={post.url}
        target="_blank"
        rel="noreferrer"
        className="text-sm font-bold text-coral-ink underline"
      >
        Open the original
      </a>
    </div>
  );
}
