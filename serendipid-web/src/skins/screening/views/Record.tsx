"use client";

import { useRef } from "react";
import CreativeReel from "@/components/CreativeReel";
import type { MediaJump } from "@/components/MediaViewer";
import { clock } from "@/lib/creativeLabels";
import type { RecordViewProps } from "../../types";
import Player from "./Player";

const seconds = (label: string) => {
  const parts = /^(\d+):(\d\d)$/.exec(label);
  return parts ? Number(parts[1]) * 60 + Number(parts[2]) : null;
};

/** A record set like a shooting script: the window stays, the statements go by
 * with their moments in the margin, and the moment that is playing is yellow. */
export default function Record(props: RecordViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef("");

  // The buttons belong to CreativeStatement; only an attribute is set on them.
  function mark(at: MediaJump) {
    const buttons = [...(root.current?.querySelectorAll<HTMLElement>('[data-ui="row"] button[data-variant="secondary"]') ?? [])];
    let now = `Slide ${at.slide}`;
    if (at.time !== undefined) {
      const passed = buttons.map((button) => seconds(button.textContent ?? "")).filter((t) => t !== null && t <= at.time! + 0.05) as number[];
      now = passed.length && at.time > 0 ? clock(Math.max(...passed)) : "";
    }
    if (now === shown.current) return;
    shown.current = now;
    for (const button of buttons) button.toggleAttribute("data-now", button.textContent === now);
  }

  return (
    <div ref={root} className="scr-record">
      <CreativeReel
        {...props}
        renderMedia={({ jump, onVideoTimeUpdate }) => (
          <Player post={props.post} jump={jump} onVideoTimeUpdate={onVideoTimeUpdate} onTime={mark} />
        )}
      />
    </div>
  );
}
