// The panel of a project: where its prints hang, and the threads from each of
// them across the board to every line it feeds.
import { $$ } from "../lib/dom";
import { clearThreads, route, thread, type Box } from "../lib/threads";

/** Below this the prints stand in a row above the ledger and there are no threads. */
const isNarrow = () => window.matchMedia("(max-width: 900px)").matches;

/** Room under the lowest print for its caption. */
const CAPTION = 88;
const HEIGHTS = [1, 0.76, 0.86, 0.7, 0.64];

export function layPanel(panel: HTMLElement) {
  const prints = $$(".atl-pp", panel);
  const n = prints.length;
  if (isNarrow() || !n) {
    for (const el of prints) el.removeAttribute("style");
    return;
  }
  const W = panel.clientWidth;
  const H = panel.clientHeight - CAPTION;
  const weight = (i: number) => HEIGHTS[i % 5];
  const drop = n === 1 ? [0.2] : [0.62, 0, 1, 0.3, 0.8];
  const gap = Math.max(28, W * 0.06);
  const lead = n === 1 ? W * 0.16 : n === 2 ? W * 0.05 : 0;
  // The tallest print is as tall as the panel allows, the rest in proportion, all scaled to the width.
  const aspect = prints.map((el) => Number(el.dataset.ar));
  const across = aspect.reduce((sum, ar, i) => sum + weight(i) * ar, 0);
  const room = W - gap * (n - 1) - lead;
  const base = Math.max(0, Math.min(H, room / across));
  let x = lead + (n === 1 ? 0 : Math.max(0, room - across * base) * 0.35);
  prints.forEach((el, i) => {
    const height = base * weight(i);
    const width = height * aspect[i];
    el.style.left = `${x.toFixed(1)}px`;
    el.style.top = `${((H - height) * drop[i % 5]).toFixed(1)}px`;
    el.style.width = `${width.toFixed(1)}px`;
    el.style.setProperty("--h", `${height.toFixed(1)}px`);
    x += width + gap;
  });
}

export function drawThreads(svg: SVGSVGElement, panel: HTMLElement, ledger: HTMLElement, at: { line?: number; post?: string }) {
  clearThreads(svg);
  if (isNarrow()) return;
  svg.setAttribute("width", String(window.innerWidth));
  svg.setAttribute("height", String(window.innerHeight));
  const left = ledger.getBoundingClientRect().left;
  const prints = $$(".atl-pp", panel);
  const boxes = prints.map((el): Box => {
    const r = el.getBoundingClientRect();
    return { x0: r.left - 9, y0: r.top - 9, x1: r.right + 9, y1: r.bottom + 9 };
  });
  prints.forEach((el, k) => {
    const pic = el.firstElementChild!.getBoundingClientRect();
    const lines = $$(`[data-line][data-id="${CSS.escape(el.dataset.id!)}"]`, ledger);
    lines.forEach((line, j) => {
      const r = line.getBoundingClientRect();
      const y = r.top + Math.min(r.height / 2, 26);
      // Only to a line that is in sight.
      if (y < 58 || y > window.innerHeight - 6) return;
      const from = { x: pic.right - 10, y: pic.top + pic.height * ((j + 1) / (lines.length + 1)) };
      const live = at.line === undefined ? at.post === el.dataset.id : at.line === Number(line.dataset.line);
      thread(svg, route(from, { x: left + 13, y }, boxes.filter((_, i) => i !== k)), live ? "is-live" : "is-rest", { still: true });
    });
  });
}
