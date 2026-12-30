"use client";

import { useRef, useSyncExternalStore } from "react";
import { duration as clock } from "../lib/words";
import { useWidth } from "./useWidth";
import { seekTo, togglePlay, toggleSound, useVideo } from "./media";
import type { Player } from "./usePlayer";

const fmt = (seconds: number) => clock(Math.max(0, seconds));

// ---- full screen ------------------------------------------------------------------
// The frame goes to full screen and not the video: a video alone on the screen
// gets the browser's own controls. Only an iPhone knows no other way.

function onFullScreen(listener: () => void) {
  document.addEventListener("fullscreenchange", listener);
  return () => document.removeEventListener("fullscreenchange", listener);
}
const useFullScreen = (frame: HTMLElement | null) => useSyncExternalStore(onFullScreen, () => frame !== null && document.fullscreenElement === frame, () => false);

function toggleFullScreen(frame: HTMLElement | null, video: HTMLVideoElement | null) {
  if (document.fullscreenElement) return void document.exitFullscreen();
  if (frame?.requestFullscreen) return void frame.requestFullscreen().catch(() => {});
  (video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
}

// ---- the picture -------------------------------------------------------------------

/** The print itself. A video plays when it is pressed; the halves of a
 * carousel turn its slides. */
export function Frame({ player, title, onTime }: { player: Player; title: string; onTime?: (time: number, duration: number) => void }) {
  const { slides, index, poster, ratio, video, frame, setFrame, setVideo, setPicture, sized, go } = player;
  const slide = slides[index];
  const several = slides.length > 1;
  const full = useFullScreen(frame);
  const turn = (event: React.MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    go(index + (event.clientX - box.left < box.width / 2 ? -1 : 1));
  };
  return (
    <div ref={setFrame} className={several && slide.kind === "picture" ? "atl-frame is-carousel" : "atl-frame"} style={{ aspectRatio: ratio }} onClick={several && slide.kind === "picture" ? turn : undefined}>
      {slide?.kind === "video" ? (
        <video
          key={slide.src}
          ref={setVideo}
          src={slide.src}
          poster={index === 0 && poster ? poster : undefined}
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-label={title}
          onClick={(event) => togglePlay(event.currentTarget)}
          onTimeUpdate={(event) => onTime?.(event.currentTarget.currentTime, event.currentTarget.duration)}
        />
      ) : (
        <div className="atl-frame-in">
          {(slide?.src ?? poster) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={slide?.src ?? poster} ref={setPicture} src={slide?.src ?? poster!} alt={several ? `Slide ${index + 1} of ${slides.length}` : ""} onLoad={(event) => sized(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} />
          ) : (
            <p className="atl-frame-none">No picture of it is kept.</p>
          )}
        </div>
      )}
      {full && video && (
        <div className="atl-full">
          <Transport player={player} />
          <Seconds player={player} />
        </div>
      )}
    </div>
  );
}

// ---- a video: its line of controls and its ruler of seconds -------------------------------

export function Transport({ player }: { player: Player }) {
  const { video, frame } = player;
  const playing = useVideo(video, (now) => now.playing);
  const muted = useVideo(video, (now) => now.muted);
  const time = useVideo(video, (now) => (now.duration ? `${fmt(now.time)} of ${fmt(now.duration)}` : fmt(now.time)));
  const full = useFullScreen(frame);
  return (
    <div className="atl-transport">
      <button type="button" className="atl-t-play" onClick={() => togglePlay(video)}>
        {playing ? "pause" : "play"}
      </button>
      <span className="atl-t-time">{time}</span>
      <span className="atl-t-gap" />
      <button type="button" className="atl-t-word" aria-label={muted ? "Sound is off. Turn it on" : "Sound is on. Turn it off"} onClick={() => toggleSound(video)}>
        {muted ? "sound off" : "sound on"}
      </button>
      <button type="button" className="atl-t-word" onClick={() => toggleFullScreen(frame, video)}>
        {full ? "leave full screen" : "full screen"}
      </button>
    </div>
  );
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/** The ruler under a video: one tick a second, a number wherever there is room
 * for one. It is also how the video is moved. `children` are marks on it. */
export function Seconds({ player, children }: { player: Player; children?: React.ReactNode }) {
  const { video } = player;
  const [ruler, width] = useWidth<HTMLDivElement>(340);
  const length = useVideo(video, (now) => now.duration);
  const time = useVideo(video, (now) => now.time);
  const dragging = useRef(false);

  const step = STEPS.find((seconds) => (width * seconds) / length >= (length >= 60 ? 46 : 34)) ?? 600;
  const perSecond = width / length;
  const numbers: number[] = [];
  for (let s = 0; length && s <= length; s += step) {
    if (s && ((length - s) / length) * width < 28) break; // no room before the end of the ruler
    numbers.push(s);
  }
  const at = `${length ? Math.min(1, time / length) * 100 : 0}%`;

  const move = (event: React.PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (video && length) seekTo(video, Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * length);
  };
  const press = (event: React.KeyboardEvent) => {
    if (event.target !== event.currentTarget || !video) return;
    const by = event.shiftKey ? 5 : 1;
    if (event.key === "ArrowRight") seekTo(video, video.currentTime + by);
    else if (event.key === "ArrowLeft") seekTo(video, video.currentTime - by);
    else if (event.key === " " || event.key === "Enter") togglePlay(video);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={ruler}
      className="atl-secs"
      role="slider"
      tabIndex={0}
      aria-label="Position in the video, in seconds"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${fmt(time)} of ${fmt(length)}`}
      style={length ? ({ "--dur": length, "--step": step, "--minor": perSecond >= 3 ? 1 : perSecond >= 0.6 ? 5 : 30 } as React.CSSProperties) : undefined}
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }}
      onPointerMove={(event) => dragging.current && move(event)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onKeyDown={press}
    >
      <div className="atl-secs-marks">{children}</div>
      <div className="atl-secs-ticks" />
      <div className="atl-secs-done" style={{ width: at }} />
      <div className="atl-secs-head" style={{ left: at }} />
      <div className="atl-secs-nums" aria-hidden>
        {numbers.map((s) => (
          <span key={s} style={{ left: `${(s / length) * 100}%` }}>
            {s < 60 ? s : fmt(s)}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---- several slides: their line of controls and their ruler -----------------------------------

export function SlideTransport({ player }: { player: Player }) {
  const { slides, index, go } = player;
  return (
    <div className="atl-transport">
      <button type="button" className="atl-t-play" aria-label="Previous slide" onClick={() => go(index - 1)}>
        back
      </button>
      <button type="button" className="atl-t-play" aria-label="Next slide" onClick={() => go(index + 1)}>
        next
      </button>
      <span className="atl-t-time" aria-live="polite">
        slide {index + 1} of {slides.length}
      </span>
    </div>
  );
}

/** The ruler of slides. `mark` gives a slide a class, on the record page. */
export function SlideRule({ player, mark }: { player: Player; mark?: (slide: number) => string }) {
  const { slides, index, go } = player;
  return (
    <div
      className="atl-slides-rule"
      role="group"
      aria-label="Slides"
      onKeyDown={(event) => {
        const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!by) return;
        event.preventDefault();
        const to = Math.max(0, Math.min(slides.length - 1, index + by));
        go(to);
        event.currentTarget.querySelectorAll("button")[to]?.focus();
      }}
    >
      {slides.map((slide, i) => (
        <button key={slide.src} type="button" className={`atl-slide-tick ${mark?.(i + 1) ?? ""}`} aria-label={`Slide ${i + 1}`} aria-current={i === index} tabIndex={i === index ? 0 : -1} onClick={() => go(i)}>
          <span className="atl-slide-n">{i + 1}</span>
        </button>
      ))}
    </div>
  );
}
