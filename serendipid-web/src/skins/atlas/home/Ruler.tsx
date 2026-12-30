"use client";

import { useCallback, useEffect, useRef } from "react";
import { MONTH_NAMES, monthName, UNDATED } from "../lib/words";
import type { Month } from "../server/archive";

/** The ruler of months: every month a column of its own saves, each a mark in
 * the colour of its picture. It is how you travel in time. `lit` holds the
 * marks a search leaves lit, by month, or null when nothing is searched. */
export default function Ruler({ months, current, lit, onMove }: { months: Month[]; current: string; lit: Record<string, number[]> | null; onMove: (key: string) => void }) {
  const cols = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scale = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const draw = useCallback(() => {
    const box = cols.current;
    const ctx = canvas.current?.getContext("2d");
    if (!box || !canvas.current || !ctx || !box.clientWidth) return;
    const W = box.clientWidth;
    const H = box.clientHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.current.width = W * dpr;
    canvas.current.height = H * dpr;
    canvas.current.style.width = `${W}px`;
    canvas.current.style.height = `${H}px`;
    ctx.scale(dpr, dpr);
    const colW = W / months.length;
    const pitch = colW >= 20 ? 3 : 2;
    const per = Math.max(2, Math.floor((colW - 3) / pitch));
    const tallest = Math.ceil(Math.max(...months.map((month) => month.marks.length)) / per);
    const py = Math.max(1.5, Math.min(4, (H - 14) / tallest));
    const buttons = box.querySelectorAll<HTMLElement>(".atl-ruler-month");
    const ticks = scale.current!.children as HTMLCollectionOf<HTMLElement>;
    months.forEach((month, i) => {
      const x0 = Math.round(i * colW) + 1;
      const on = lit && new Set(lit[month.key]);
      month.marks.forEach((mean, k) => {
        ctx.globalAlpha = !on || on.has(k) ? 1 : 0.13;
        ctx.fillStyle = mean ? `#${mean}` : "#777";
        ctx.fillRect(x0 + (k % per) * pitch, H - (Math.floor(k / per) + 1) * py, pitch - 1, Math.max(1, py - 1));
      });
      buttons[i].style.setProperty("--top-y", `${Math.max(0, H - Math.ceil(month.marks.length / per) * py - 4)}px`);
      for (const el of [buttons[i], ticks[i]]) {
        el.style.left = `${Math.round(i * colW)}px`;
        el.style.width = `${Math.ceil(colW)}px`;
      }
    });
  }, [months, lit]);

  useEffect(() => {
    draw();
    const watch = new ResizeObserver(draw);
    if (cols.current) watch.observe(cols.current);
    return () => watch.disconnect();
  }, [draw]);

  function step(event: React.KeyboardEvent, i: number) {
    const next = months[i + (event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : NaN)];
    if (!next) return;
    event.preventDefault();
    onMove(next.key);
    cols.current?.querySelector<HTMLElement>(`[data-m="${next.key}"]`)?.focus();
  }

  return (
    <footer className="atl-ruler" aria-label="Months of the archive">
      <div
        ref={cols}
        className="atl-ruler-cols"
        // Dragging along the ruler travels through the months.
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={() => (dragging.current = false)}
        onPointerMove={(event) => {
          if (!dragging.current || event.pointerType !== "mouse" || !(event.buttons & 1)) return;
          const box = event.currentTarget.getBoundingClientRect();
          const at = Math.floor(((event.clientX - box.left) / box.width) * months.length);
          onMove(months[Math.max(0, Math.min(months.length - 1, at))].key);
        }}
      >
        <canvas ref={canvas} />
        {months.map((month, i) => (
          <button
            key={month.key}
            type="button"
            data-m={month.key}
            className={month.key === current ? "atl-ruler-month is-lit" : "atl-ruler-month"}
            aria-current={month.key === current ? "true" : undefined}
            aria-label={`${monthName(month.key)}, ${month.marks.length} saved`}
            title={`${monthName(month.key)}: ${month.marks.length} saved`}
            onClick={() => onMove(month.key)}
            onKeyDown={(event) => step(event, i)}
          >
            <span className="atl-ruler-n">{month.marks.length}</span>
          </button>
        ))}
      </div>
      <div ref={scale} className="atl-ruler-scale" aria-hidden>
        {months.map(({ key }) => {
          const january = key.endsWith("-01");
          return (
            <span key={key} className={`atl-ruler-tick${january ? " is-year" : ""}${key === UNDATED ? " is-undated" : ""}`}>
              <span className="atl-ruler-letter">{key === UNDATED ? "–" : MONTH_NAMES[Number(key.slice(5)) - 1][0]}</span>
              {january && <span className="atl-ruler-year atl-numeral">{key.slice(0, 4)}</span>}
            </span>
          );
        })}
      </div>
    </footer>
  );
}
