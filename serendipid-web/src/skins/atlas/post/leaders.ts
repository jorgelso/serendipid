// The leader lines of a save. Beside each edge of the print runs a short rule
// with a station for every note, at even steps. A leader goes level from its
// note, turns once and ends on its station: it touches the rule, never a spot
// in the picture. The note about length and dates hangs from the ruler of
// seconds (or of slides) instead, because that is what it is about.
import { $$, h } from "../lib/dom";

interface Leader {
  el: HTMLElement;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How far from the print it turns. */
  turn: number;
  onRuler: boolean;
}

const path = (d: string, name: string) => h<SVGPathElement>("path", { d, class: name });

export function drawLeaders(svg: SVGSVGElement, stage: HTMLElement, frame: HTMLElement) {
  svg.textContent = "";
  if (window.matchMedia("(max-width: 1040px)").matches) return;
  const table = stage.getBoundingClientRect();
  const print = frame.getBoundingClientRect();
  svg.setAttribute("width", String(table.width));
  svg.setAttribute("height", String(table.height));
  const top = print.top - table.top;
  const bottom = print.bottom - table.top;
  const ruler = stage.querySelector(".atl-specimen :is(.atl-secs, .atl-slides-rule)");

  for (const side of ["l", "r"] as const) {
    const dir = side === "l" ? -1 : 1;
    const edge = (side === "l" ? print.left : print.right) - table.left;
    const rail = edge + dir * 9;
    const notes = $$(`.atl-notes-${side} > .atl-note`, stage);
    const hanging = ruler ? notes.find((el) => el.dataset.k === "facts") : undefined;
    const plain = notes.filter((el) => el !== hanging);
    const place = (el: HTMLElement, x1: number, y1: number, onRuler: boolean): Leader => {
      const box = el.getBoundingClientRect();
      return { el, x1, y1, onRuler, y0: box.top - table.top + 0.5, x0: (side === "l" ? box.right : box.left) - table.left, turn: 22 };
    };
    const leaders = plain.map((el, k) => place(el, rail, top + ((k + 0.5) / plain.length) * (bottom - top), false));
    if (hanging && ruler) leaders.push(place(hanging, edge, ruler.getBoundingClientRect().top - table.top + 0.5, true));
    leaders.sort((a, b) => a.y1 - b.y1);
    // Each turns at its own distance from the print, so that none crosses another.
    const downs = leaders.filter((it) => it.y1 > it.y0 + 1);
    const ups = leaders.filter((it) => it.y1 < it.y0 - 1);
    downs.forEach((it, k) => (it.turn = 22 + k * 8));
    ups.forEach((it, k) => (it.turn = 22 + (ups.length - 1 - k) * 8));

    svg.append(path(`M${rail} ${top}V${bottom}`, "atl-leader-rail"));
    for (const it of leaders) {
      svg.append(path(`M${it.x0} ${it.y0}H${edge + dir * it.turn}V${it.y1}H${it.x1}`, "atl-leader"));
      svg.append(path(it.onRuler ? `M${it.x1} ${it.y1 - 5}V${it.y1 + 12}` : `M${rail - 4} ${it.y1}H${rail + 4}`, "atl-leader-stop"));
    }
  }
}
