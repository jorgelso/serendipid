"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MediaViewer, { type MediaJump } from "@/components/MediaViewer";
import { clock } from "@/lib/creativeLabels";
import { classifyMedia } from "@/lib/media";
import type { ClientPost } from "@/types/domain";

const CELLS = 10;
const CELL_WIDTH = 96;
const GLOW_EVERY_MS = 280;

const PLAY = "M0 0l9 5.5L0 11z";
const PAUSE = "M0 0h3v11H0zM6 0h3v11H6z";

function event(target: HTMLVideoElement, name: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    target.addEventListener(name, () => done(true), { once: true, signal });
    signal.addEventListener("abort", () => done(false), { once: true });
  });
}

/** Ten frames of the open video, cut in the browser, as the bar to move along it. */
function Scrub({ src, video, time, duration, ratio }: { src: string; video: () => HTMLVideoElement | null; time: number; duration: number; ratio: number }) {
  const cells = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stop = new AbortController();
    const reader = document.createElement("video");
    reader.muted = true;
    reader.playsInline = true;
    reader.preload = "metadata";
    (async () => {
      const ready = event(reader, "loadedmetadata", stop.signal);
      reader.src = src;
      if (!(await ready)) return;
      for (let i = 0; i < CELLS && !stop.signal.aborted; i++) {
        const seeked = event(reader, "seeked", stop.signal);
        reader.currentTime = Math.min(reader.duration - 0.05, ((i + 0.5) / CELLS) * reader.duration);
        if (!(await seeked)) return;
        const canvas = cells.current?.children[i] as HTMLCanvasElement | undefined;
        if (!canvas) return;
        canvas.width = CELL_WIDTH;
        canvas.height = Math.round((CELL_WIDTH * reader.videoHeight) / reader.videoWidth) || CELL_WIDTH;
        canvas.getContext("2d")?.drawImage(reader, 0, 0, canvas.width, canvas.height);
      }
    })().catch(() => {}); // The bar works without its pictures.
    return () => {
      stop.abort();
      reader.removeAttribute("src");
      reader.load();
    };
  }, [src]);

  const seek = (clientX: number) => {
    const box = root.current?.getBoundingClientRect();
    const player = video();
    if (box && player && duration) player.currentTime = Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * duration;
  };
  const step = (seconds: number) => {
    const player = video();
    if (player) player.currentTime = Math.min(duration, Math.max(0, player.currentTime + seconds));
  };
  const share = duration ? time / duration : 0;

  return (
    <div
      ref={root}
      className="scr-scrub"
      role="slider"
      tabIndex={0}
      aria-label="Position in the video"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${clock(time)} of ${clock(duration)}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e.clientX);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seek(e.clientX)}
      onKeyDown={(e) => {
        const seconds = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
        if (!seconds) return;
        e.preventDefault();
        step(seconds);
      }}
    >
      <div ref={cells} className="scr-cells" aria-hidden="true" style={{ "--cell-ar": ratio } as React.CSSProperties}>
        {Array.from({ length: CELLS }, (_, i) => (
          <canvas key={i} width={1} height={1} data-past={share > 0 && (i + 0.5) / CELLS <= share ? "" : undefined} />
        ))}
      </div>
      <i style={{ left: `${share * 100}%` }} />
    </div>
  );
}

/** The window of a post: its video with a strip of its own frames to move
 * along, or its pictures one at a time. Around it, the light of what is shown.
 * What cannot be played here is left to the shared viewer, which explains why. */
export default function Player({
  post,
  jump,
  onVideoTimeUpdate,
  onTime,
  onDuration,
}: {
  post: ClientPost;
  jump?: MediaJump;
  onVideoTimeUpdate?: (currentTime: number, duration: number) => void;
  /** The moment shown, in seconds, or the slide from 1. */
  onTime?: (at: MediaJump) => void;
  onDuration?: (seconds: number) => void;
}) {
  const { videos, images } = classifyMedia(post.media_urls);
  const isVideo = videos.length > 0;
  const items = isVideo ? videos : images;

  const video = useRef<HTMLVideoElement>(null);
  const getVideo = useCallback(() => video.current, []);
  const light = useRef<HTMLCanvasElement>(null);
  const lastLight = useRef(0);
  const [index, setIndex] = useState(0);
  const [handledJump, setHandledJump] = useState<MediaJump>();
  const [ratio, setRatio] = useState(isVideo ? 9 / 16 : 4 / 5);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);

  // The same rule as MediaViewer: a moment is in the first video, a slide is a picture.
  if (jump && jump !== handledJump) {
    setHandledJump(jump);
    setIndex(isVideo ? 0 : Math.min(items.length - 1, Math.max(0, (jump.slide ?? 1) - 1)));
  }
  useEffect(() => {
    const player = video.current;
    const to = jump?.time;
    if (!player || to === undefined) return;
    const go = () => {
      player.currentTime = to;
    };
    if (player.readyState > 0) return go();
    player.addEventListener("loadedmetadata", go, { once: true });
    return () => player.removeEventListener("loadedmetadata", go);
  }, [jump]);

  if (items.length === 0) return <MediaViewer post={post} />;

  const src = items[Math.min(index, items.length - 1)];
  const many = items.length > 1;

  function show(next: number) {
    const to = (next + items.length) % items.length;
    setIndex(to);
    if (isVideo) {
      setTime(0);
      setDuration(0);
      setPlaying(false);
    } else onTime?.({ slide: to + 1 });
  }
  function toggle() {
    const player = video.current;
    if (!player) return;
    if (player.paused) player.play().catch(() => {});
    else player.pause();
  }
  function follow(player: HTMLVideoElement) {
    const now = performance.now();
    if (!light.current || now - lastLight.current < GLOW_EVERY_MS) return;
    lastLight.current = now;
    light.current.getContext("2d")?.drawImage(player, 0, 0, light.current.width, light.current.height);
    light.current.dataset.on = "";
  }

  return (
    <div data-ui="media" className="scr-player" style={{ "--ar": ratio } as React.CSSProperties}>
      <div className="scr-window">
        {(isVideo ? post.thumbnail : src) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} className="scr-glow" src={isVideo ? post.thumbnail! : src} alt="" aria-hidden="true" />
        )}
        {isVideo && <canvas ref={light} className="scr-glow scr-live" width={18} height={32} aria-hidden="true" />}
        {isVideo ? (
          <video
            key={src}
            ref={video}
            src={src}
            poster={post.thumbnail ?? undefined}
            playsInline
            preload="metadata"
            muted={muted}
            aria-label={post.title || "Untitled reel"}
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              const { videoWidth, videoHeight, duration: length } = e.currentTarget;
              if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight);
              if (!Number.isFinite(length)) return;
              setDuration(length);
              onDuration?.(length);
            }}
            onSeeked={(e) => {
              setTime(e.currentTarget.currentTime);
              if (e.currentTarget.currentTime > 0) follow(e.currentTarget);
              onTime?.({ time: e.currentTarget.currentTime });
            }}
            onTimeUpdate={(e) => {
              const player = e.currentTarget;
              setTime(player.currentTime);
              if (player.currentTime > 0) follow(player);
              onVideoTimeUpdate?.(player.currentTime, player.duration);
              onTime?.({ time: player.currentTime });
            }}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="scr-picture"
            src={src}
            alt={`${post.title || "Untitled post"}${many ? `, picture ${index + 1}` : ""}`}
            onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 1)}
          />
        )}
      </div>

      {isVideo && duration > 0 && <Scrub key={src} src={src} video={getVideo} time={time} duration={duration} ratio={ratio} />}
      {!isVideo && many && (
        <div className="scr-slides" role="group" aria-label="Pictures">
          {items.map((item, i) => (
            <button key={item} type="button" aria-label={`Picture ${i + 1}`} aria-pressed={i === index} onClick={() => show(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}

      <div data-ui="media-controls" className="scr-controls">
        {isVideo && (
          <button type="button" onClick={toggle} data-on={playing || undefined}>
            <svg viewBox="0 0 9 11" aria-hidden="true">
              <path d={playing ? PAUSE : PLAY} />
            </svg>
            {playing ? "Pause" : "Play"}
          </button>
        )}
        {many && (
          <>
            <button type="button" onClick={() => show(index - 1)}>Previous</button>
            <span>
              <b>{index + 1}</b> of {items.length}
            </span>
            <button type="button" onClick={() => show(index + 1)}>Next</button>
          </>
        )}
        {isVideo && (
          <>
            <span>
              <b>{clock(time)}</b> / {duration ? clock(duration) : "–:––"}
            </span>
            <button type="button" className="scr-end" onClick={() => setMuted((m) => !m)}>
              {muted ? "Sound off" : "Sound on"}
            </button>
            <button
              type="button"
              onClick={() => {
                const player = video.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
                if (player?.requestFullscreen) player.requestFullscreen().catch(() => {});
                else player?.webkitEnterFullscreen?.();
              }}
            >
              Full screen
            </button>
          </>
        )}
      </div>
    </div>
  );
}
