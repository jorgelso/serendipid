"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaJump } from "@/components/MediaViewer";
import type { AtlasPost } from "../lib/words";
import { seekTo, slidesOf, togglePlay, type Slide } from "./media";

/** The print that plays. The parts in Player.tsx draw it; a page puts them
 * where it needs them. */
export interface Player {
  slides: Slide[];
  /** The slide in view, from 0. */
  index: number;
  /** The video in view, once it is on the page. */
  video: HTMLVideoElement | null;
  frame: HTMLDivElement | null;
  /** Width by height of what is shown. */
  ratio: number;
  poster: string | null;
  go: (index: number) => void;
  /** Goes to a second of the first video. */
  seek: (time: number) => void;
  setFrame: (el: HTMLDivElement | null) => void;
  setVideo: (el: HTMLVideoElement | null) => void;
  setPicture: (el: HTMLImageElement | null) => void;
  /** The true size of the media, once it is known. */
  sized: (width: number, height: number) => void;
}

const firstVideo = (slides: Slide[]) => slides.findIndex((slide) => slide.kind === "video");

/** `start` is the slide or the second to open at. With `atVideo` a post with
 * several slides opens at its first video. */
export function usePlayer(post: AtlasPost, mediaUrls: string[], start?: MediaJump, atVideo = false): Player {
  const slides = useMemo(() => slidesOf(mediaUrls), [mediaUrls]);
  const [index, setIndex] = useState(() => {
    const wanted = start?.slide ? start.slide - 1 : atVideo || start?.time !== undefined ? firstVideo(slides) : 0;
    return Math.max(0, Math.min(slides.length - 1, wanted));
  });
  const [video, putVideo] = useState<HTMLVideoElement | null>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [ratio, setRatio] = useState(post.w / post.h);
  // Where to go once the video has loaded.
  const wanted = useRef<number | null>(start?.time ?? null);

  const sized = useCallback((width: number, height: number) => {
    if (width && height) setRatio(width / height);
  }, []);

  const setVideo = useCallback(
    (el: HTMLVideoElement | null) => {
      putVideo(el);
      if (!el) return;
      const loaded = () => {
        sized(el.videoWidth, el.videoHeight);
        if (wanted.current !== null) seekTo(el, wanted.current);
        wanted.current = null;
      };
      // It can have loaded before the page came to life.
      if (el.readyState > 0) loaded();
      else el.addEventListener("loadedmetadata", loaded, { once: true });
    },
    [sized]
  );
  const setPicture = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete) sized(el.naturalWidth, el.naturalHeight);
    },
    [sized]
  );

  // The space bar plays when nothing else has the focus.
  useEffect(() => {
    if (!video) return;
    const press = (event: KeyboardEvent) => {
      if (event.key !== " " || event.target !== document.body) return;
      event.preventDefault();
      togglePlay(video);
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [video]);

  const go = (to: number) => setIndex(Math.max(0, Math.min(slides.length - 1, to)));
  const first = firstVideo(slides);
  const seek = (time: number) => {
    if (video && index === first && video.readyState > 0) return seekTo(video, time);
    wanted.current = time;
    if (first >= 0) go(first);
  };

  return { slides, index, video, frame, ratio, poster: post.thumb, go, seek, setFrame, setVideo, setPicture, sized };
}

/** The class that lays a print out by its shape. */
export const shapeOf = (ratio: number) => (ratio > 1.05 ? "is-wide" : ratio > 0.7 ? "is-squarish" : "is-upright");
