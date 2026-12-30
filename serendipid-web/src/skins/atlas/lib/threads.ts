// Thread. One rule for the whole style: a thread runs from a save to the thing
// that save is the reason for, and the reason is written where it lands or in
// the ledger. It is taut between pins: where a picture or a heading is in its
// way it is led round a pin at a corner.
import { $$, h } from "./dom";

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The box of an element inside a container, grown by a margin. */
export function boxOf(el: Element, container: Element, pad = 0): Box {
  const a = el.getBoundingClientRect();
  const c = container.getBoundingClientRect();
  return { x0: a.left - c.left - pad, y0: a.top - c.top - pad, x1: a.right - c.left + pad, y1: a.bottom - c.top + pad };
}

/** Whether a segment passes through the inside of a box. */
function cuts(p: Point, q: Point, r: Box): boolean {
  const e = 0.75;
  const x0 = r.x0 + e;
  const y0 = r.y0 + e;
  const x1 = r.x1 - e;
  const y1 = r.y1 - e;
  if (x1 <= x0 || y1 <= y0) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [den, num] of [
    [-dx, p.x - x0],
    [dx, x1 - p.x],
    [-dy, p.y - y0],
    [dy, y1 - p.y],
  ]) {
    if (den === 0) {
      if (num < 0) return false;
      continue;
    }
    const t = num / den;
    if (den < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t1 - t0 > 1e-6;
}

/** The shortest way from a to b that goes through no box: straight if it can, else round corners. */
export function route(a: Point, b: Point, boxes: Box[]): Point[] {
  const clear = (p: Point, q: Point) => !boxes.some((r) => cuts(p, q, r));
  if (clear(a, b)) return [a, b];
  const inside = (p: Point) => boxes.some((r) => p.x > r.x0 + 0.75 && p.x < r.x1 - 0.75 && p.y > r.y0 + 0.75 && p.y < r.y1 - 0.75);
  const nodes = [a, b];
  for (const r of boxes) {
    for (const p of [
      { x: r.x0, y: r.y0 },
      { x: r.x1, y: r.y0 },
      { x: r.x0, y: r.y1 },
      { x: r.x1, y: r.y1 },
    ]) {
      if (!inside(p)) nodes.push(p);
    }
  }
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  const far = nodes.map((p) => Math.hypot(p.x - b.x, p.y - b.y));
  dist[0] = 0;
  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!done[i] && dist[i] + far[i] < best) {
        best = dist[i] + far[i];
        u = i;
      }
    }
    if (u < 0 || u === 1) break;
    done[u] = true;
    for (let v = 1; v < n; v++) {
      if (done[v]) continue;
      const d = dist[u] + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].y - nodes[u].y);
      if (d < dist[v] && clear(nodes[u], nodes[v])) {
        dist[v] = d;
        prev[v] = u;
      }
    }
  }
  if (prev[1] < 0) return [a, b];
  const way: Point[] = [];
  for (let i = 1; i >= 0; i = prev[i]) {
    way.unshift(nodes[i]);
    if (i === 0) break;
  }
  return way;
}

export function threadLayer(container: Element): SVGSVGElement {
  const svg = h<SVGSVGElement>("svg", { class: "atl-threads", "aria-hidden": "true" });
  container.append(svg);
  return svg;
}

interface ThreadOptions {
  /** A short word or number set at the far end. */
  tag?: string | number | null;
  tagAt?: Point | null;
  /** Draws it at once instead of running it out. */
  still?: boolean;
}

/** Draws a thread through points: a pin at each end, a smaller one wherever it turns.
 * The class is "is-rest" for a thread that is always there, "is-live" for a chosen one. */
export function thread(svg: SVGSVGElement, points: Point[], cls: string, { tag, tagAt, still }: ThreadOptions = {}): SVGGElement {
  const g = h<SVGGElement>("g", { class: `atl-thread ${cls}` });
  const line = h<SVGPathElement>("path", { d: points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("") });
  g.append(line);
  points.forEach((p, i) => {
    const end = i === 0 || i === points.length - 1;
    g.append(h("circle", { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: end ? 2.8 : 1.9 }));
  });
  if (tag != null) {
    const at = tagAt ?? points[points.length - 1];
    const width = 9 + String(tag).length * 7;
    g.append(
      h(
        "g",
        { class: "atl-ttag" },
        h("rect", { x: (at.x - width / 2).toFixed(1), y: (at.y - 17).toFixed(1), width, height: 17 }),
        h("text", { x: at.x.toFixed(1), y: (at.y - 3.5).toFixed(1), "text-anchor": "middle", text: String(tag) })
      )
    );
  }
  svg.append(g);
  if (!still && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    let length = 0;
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    line.style.strokeDasharray = String(length);
    line.style.strokeDashoffset = String(length);
    requestAnimationFrame(() => requestAnimationFrame(() => (line.style.strokeDashoffset = "0")));
    setTimeout(() => {
      line.style.strokeDasharray = "";
      line.style.strokeDashoffset = "";
    }, 260);
  }
  return g;
}

export const clearThreads = (svg: SVGSVGElement) => $$("g.atl-thread", svg).forEach((g) => g.remove());
