// Small helpers for the parts of the Atlas that lay themselves out by
// measuring (the plates, the threads, the ledger). They build plain elements
// inside a box React gives them and never touch anything outside it.

type Attrs = Record<string, unknown>;
type Kid = Node | string | number | null | undefined | false;

const SVG = new Set(["svg", "line", "circle", "path", "g", "rect", "text"]);

/** An element with attributes, listeners (`onclick`) and children. */
export function h<T extends Element = HTMLElement>(tag: string, attrs?: Attrs | null, ...kids: (Kid | Kid[])[]): T {
  const el = SVG.has(tag) ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value == null || value === false) continue;
    if (key === "text") el.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value as EventListener);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el as unknown as T;
}

export const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode) => [...root.querySelectorAll<T>(selector)];

export const isPhone = () => window.matchMedia("(max-width: 760px)").matches;

// Some thumbnails were saved with rounded corners in them, which show as black
// corners on a square print. Where the corners are dark and the picture beside
// them is not, the picture is enlarged a little inside its frame.
export function squareUp(img: HTMLImageElement): HTMLImageElement {
  const run = () => {
    try {
      const w = 96;
      const height = Math.max(8, Math.round((w * img.naturalHeight) / img.naturalWidth));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = height;
      const g = canvas.getContext("2d", { willReadFrequently: true });
      if (!g) return;
      g.drawImage(img, 0, 0, w, height);
      const light = (x: number, y: number) => {
        const [r, green, b] = g.getImageData(x, y, 1, 1).data;
        return 0.299 * r + 0.587 * green + 0.114 * b;
      };
      const k = 8;
      const corners = [
        [0, 0, k, k],
        [w - 1, 0, w - 1 - k, k],
        [0, height - 1, k, height - 1 - k],
        [w - 1, height - 1, w - 1 - k, height - 1 - k],
      ];
      const dark = corners.filter(([x, y, xi, yi]) => light(x, y) < 30 && light(xi, yi) > light(x, y) + 30);
      if (dark.length >= 3) img.classList.add("is-rounded");
    } catch {
      // A picture from another host may be shown but not read.
    }
  };
  if (img.complete && img.naturalWidth) run();
  else img.addEventListener("load", run, { once: true });
  return img;
}
