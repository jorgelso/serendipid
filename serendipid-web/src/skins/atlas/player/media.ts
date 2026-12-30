// What a print can show, and the video in it as something a component can read.
import { useCallback, useSyncExternalStore } from "react";
import { classifyMedia } from "@/lib/media";

export interface Slide {
  src: string;
  kind: "video" | "picture";
}

const place = (url: string) => Number(url.split("/").pop()?.match(/^\d+/)?.[0] ?? 0);
const isThumbnail = (url: string) => /thumb/i.test(url.split("/").pop() ?? "");

/** Everything stored of a save, in the order it was posted. The picture that
 * comes with a video is not a slide of its own. */
export function slidesOf(urls: string[]): Slide[] {
  const { videos, images } = classifyMedia(urls);
  const pictures = videos.length ? images.filter((url) => !isThumbnail(url)) : images;
  return [...videos.map((src): Slide => ({ src, kind: "video" })), ...pictures.map((src): Slide => ({ src, kind: "picture" }))].sort((a, b) => place(a.src) - place(b.src));
}

/** What a video is doing, as of its last event. */
export interface Now {
  time: number;
  /** 0 until it is known. */
  duration: number;
  playing: boolean;
  muted: boolean;
}

const STILL: Now = { time: 0, duration: 0, playing: false, muted: false };
const EVENTS = ["loadedmetadata", "durationchange", "timeupdate", "seeking", "seeked", "play", "pause", "ended", "volumechange", "emptied"];

const read = (video: HTMLVideoElement): Now => ({
  time: video.currentTime,
  duration: Number.isFinite(video.duration) ? video.duration : 0,
  playing: !video.paused,
  muted: video.muted,
});

// The clock of a video moves between two reads, so what is shown is what it
// said at its last event.
const last = new WeakMap<HTMLVideoElement, Now>();

/** One value of a video, kept up to date. The component draws again only when it changes. */
export function useVideo<T extends string | number | boolean>(video: HTMLVideoElement | null, pick: (now: Now) => T): T {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!video) return () => {};
      const heard = () => {
        last.set(video, read(video));
        listener();
      };
      last.set(video, read(video));
      EVENTS.forEach((name) => video.addEventListener(name, heard));
      return () => EVENTS.forEach((name) => video.removeEventListener(name, heard));
    },
    [video]
  );
  return useSyncExternalStore(
    subscribe,
    () => pick((video && last.get(video)) || STILL),
    () => pick(STILL)
  );
}

export function togglePlay(video: HTMLVideoElement | null) {
  if (!video) return;
  if (video.paused) video.play().catch(() => {});
  else video.pause();
}

export function toggleSound(video: HTMLVideoElement | null) {
  if (video) video.muted = !video.muted;
}

/** Goes to a second of the video, never quite to its end. */
export function seekTo(video: HTMLVideoElement, time: number) {
  const most = Number.isFinite(video.duration) ? video.duration - 0.05 : time;
  video.currentTime = Math.max(0, Math.min(most, time));
}
