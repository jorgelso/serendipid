// The contact sheet of the Library and the ledger with the same references.
// It lays itself out by measuring (how large a print is at a zoom, where a line
// of prints ends), so it builds its own elements inside two boxes React gives it.
import { creativeHref, clock } from "@/lib/creativeLabels";
import { $$, h, isPhone } from "../lib/dom";
import { no, seeded } from "../lib/words";
import { bands, craftWord, groupOf, jobNote, lookScore, PENDING, refFacts, roleWord, whyLook, type Found, type Ref } from "./refs";

export type SheetView = "pictures" | "colour" | "index";

/** Prints in a row, from the farthest zoom to the nearest. */
export const COLS = { wide: [30, 24, 18, 14, 10, 8, 6], phone: [12, 9, 7, 5, 4, 3, 2] };
export const START_ZOOM = 2;

interface Host {
  sheet: HTMLElement;
  rows: HTMLElement;
  isAway: () => boolean;
  /** Whether a click on a print chooses it for an idea. */
  isPicking: () => boolean;
  /** Goes to a page of the app. */
  go: (href: string) => void;
  onPick: (id: string) => void;
  onMine: (ref: Ref) => void;
  /** The chosen reference, and the box where its actions go. */
  onEntry: (ref: Ref | null, slot: HTMLElement | null) => void;
}

interface Group {
  name: string;
  list: Ref[];
  el: HTMLElement;
  note: HTMLElement;
}

interface Tie {
  ref: Ref;
  why: string;
}

const TIES = 3;

export class Sheet {
  private refs: Ref[] = []; // newest first
  private byId = new Map<string, Ref>();
  private key = "";
  private groups: Group[] = [];
  private sections: { list: Ref[]; el: HTMLElement }[] = [];
  private printEl = new Map<string, HTMLAnchorElement>();
  private rowEl = new Map<string, HTMLAnchorElement>();
  private lit: Set<string> | null = null;
  private found: Found | null = null;
  private view: SheetView = "pictures";
  private zoom = START_ZOOM;
  private selected: string | null = null;
  private pointed: string | null = null;
  private off = new AbortController();

  constructor(private host: Host) {
    this.listen();
    let timer = 0;
    window.addEventListener(
      "resize",
      () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => this.lay(), 120);
      },
      { signal: this.off.signal }
    );
  }

  destroy() {
    this.off.abort();
    this.host.onEntry(null, null);
    this.host.sheet.textContent = "";
    this.host.rows.textContent = "";
  }

  // ---- what the page tells it ---------------------------------------------------

  /** The references. The same ones again (after a mark was saved) change nothing on the sheet. */
  show(refs: Ref[]) {
    this.refs = refs;
    this.byId = new Map(refs.map((ref) => [ref.id, ref]));
    const key = JSON.stringify(refs.map((ref) => [ref.id, ref.line, ref.crafts, ref.job, ref.palette.length, ref.w]));
    if (key === this.key) return;
    this.key = key;
    this.renderSheet();
    this.renderLedger();
    this.lay();
  }

  /** What a filter leaves lit, or null when nothing is filtered. */
  light(lit: Set<string> | null, found: Found | null) {
    this.lit = lit;
    if (found !== this.found) {
      this.found = found;
      this.renderLedger();
    }
    this.host.sheet.classList.toggle("is-filtering", lit !== null);
    for (const [id, el] of this.printEl) el.classList.toggle("is-match", this.isLit(id));
    for (const [id, el] of this.rowEl) el.hidden = !this.isLit(id);
    for (const { el } of this.sections) for (const said of $$(".atl-l-said", el)) said.hidden = !this.isLit(said.dataset.of!);
    for (const group of this.groups) {
      const n = group.list.filter((ref) => this.isLit(ref.id)).length;
      group.note.textContent = lit ? `${n} lit` : "";
      group.el.classList.toggle("is-dark", n === 0);
    }
    for (const section of this.sections) section.el.hidden = !section.list.some((ref) => this.isLit(ref.id));
    this.placeEntry();
  }

  /** The owner's marks: his references, and the posts chosen for an idea in their order. */
  mark(isMine: (ref: Ref) => boolean, picks: string[]) {
    for (const ref of this.refs) {
      const print = this.printEl.get(ref.id)!;
      const row = this.rowEl.get(ref.id)!;
      const mine = isMine(ref);
      const k = picks.indexOf(ref.id);
      print.classList.toggle("is-mine", mine);
      print.classList.toggle("is-picked", k >= 0);
      if (k >= 0) print.dataset.pick = String(k + 1);
      else delete print.dataset.pick;
      row.classList.toggle("is-mine", mine);
      row.classList.toggle("is-picked", k >= 0);
      row.querySelector(".atl-r-date")!.replaceChildren(
        ...(k >= 0 ? [h("span", { class: "atl-l-pick", title: "Chosen for an idea", text: `idea ${k + 1}` })] : []),
        ...(mine ? [h("span", { class: "atl-l-mine", title: "My reference", text: "reference" })] : [])
      );
    }
  }

  setZoom(zoom: number) {
    this.zoom = zoom;
    this.lay();
  }

  setView(view: SheetView) {
    this.view = view;
    this.host.sheet.classList.toggle("is-colour", view === "colour");
    if (view === "index") {
      this.showRowPictures();
      this.placeEntry();
    } else this.lay();
  }

  /** The size of the prints for the width there is. */
  lay() {
    const { sheet } = this.host;
    if (!sheet.clientWidth) return;
    const phone = isPhone();
    const cols = COLS[phone ? "phone" : "wide"][this.zoom];
    const gap = phone ? (cols >= 9 ? 3 : cols >= 5 ? 5 : 10) : cols >= 24 ? 3 : cols >= 14 ? 5 : cols >= 10 ? 8 : 12;
    const width = (sheet.clientWidth - gap * (cols - 1)) / cols;
    sheet.style.setProperty("--h", `${(width / 0.5625).toFixed(2)}px`);
    sheet.style.setProperty("--gap", `${gap}px`);
    sheet.classList.toggle("is-close", cols <= (phone ? 3 : 8));
    sheet.classList.toggle("is-far", cols >= (phone ? 9 : 24));
    this.placeEntry();
  }

  // ---- the sheet ----------------------------------------------------------------

  private isLit = (id: string) => this.lit === null || this.lit.has(id);

  private printNode(ref: Ref): HTMLAnchorElement {
    const a = h<HTMLAnchorElement>(
      "a",
      { class: "atl-cprint", href: creativeHref(ref.id), "data-id": ref.id, tabindex: "-1", lang: ref.role ? undefined : ref.lang, "aria-label": `${ref.line} By ${ref.user}.` },
      h(
        "span",
        { class: "atl-cpic" },
        ref.thumb ? h("img", { src: ref.thumb, alt: "", loading: "lazy", decoding: "async", width: ref.w, height: ref.h, draggable: "false", class: ref.rounded ? "is-rounded" : undefined }) : null,
        h("span", { class: "atl-cfield", style: `background: ${bands(ref.palette, "180deg")}` })
      ),
      h("span", { class: "atl-cpal", style: `background: ${bands(ref.palette)}` }),
      h("span", { class: "atl-cn", "aria-hidden": "true", text: no(ref.n) }),
      h("span", { class: "atl-cline", "aria-hidden": "true", text: ref.line })
    );
    a.style.setProperty("--ar", (ref.w / ref.h).toFixed(4));
    return a;
  }

  private renderSheet() {
    const { sheet } = this.host;
    sheet.textContent = "";
    this.printEl = new Map();
    const byName = new Map<string, Ref[]>();
    for (const ref of this.refs) byName.set(groupOf(ref), [...(byName.get(groupOf(ref)) ?? []), ref]);
    // The largest craft first; what was not analysed yet at the end.
    this.groups = [...byName]
      .sort(([a, x], [b, y]) => Number(a === PENDING) - Number(b === PENDING) || y.length - x.length)
      .map(([name, list]) => {
        const note = h("span", { class: "atl-cgroup-note" });
        const el = h(
          "section",
          { class: "atl-cgroup" },
          h("h2", { class: "atl-cgroup-head" }, h("span", { class: "atl-cgroup-name", text: name }), h("span", { class: "atl-cgroup-n atl-numeral", text: list.length }), note),
          h("div", { class: "atl-cstrip" }, list.map((ref) => {
            const print = this.printNode(ref);
            this.printEl.set(ref.id, print);
            return print;
          }))
        );
        sheet.append(el);
        return { name, list, el, note };
      });
    const first = sheet.querySelector<HTMLElement>(".atl-cprint");
    if (first) first.tabIndex = 0;
  }

  // ---- the ledger ---------------------------------------------------------------

  private rowNode(ref: Ref): HTMLAnchorElement {
    const note = jobNote(ref);
    return h<HTMLAnchorElement>(
      "a",
      { class: "atl-row atl-lrow", href: creativeHref(ref.id), "data-id": ref.id },
      h("span", { class: "atl-r-no", text: no(ref.n) }),
      h("span", { class: "atl-r-pic" }, ref.thumb ? h("img", { "data-src": ref.thumb, alt: "", width: ref.w, height: ref.h }) : null),
      h(
        "span",
        { class: "atl-r-title" },
        h("span", { class: "atl-r-head atl-l-title", lang: ref.lang, text: ref.title }),
        ref.line === ref.title ? h("span", { class: "atl-l-line atl-l-same", lang: ref.lang, text: ref.line }) : h("span", { class: "atl-l-line", text: ref.line }),
        note ? h("span", { class: "atl-r-why", text: note }) : null
      ),
      h("span", { class: "atl-r-maker", text: ref.user }),
      h("span", { class: "atl-r-cat atl-l-role", text: ref.role ? roleWord(ref.role) : "" }),
      h("span", { class: "atl-r-cat atl-l-crafts", text: ref.crafts.map(craftWord).join(", ") }),
      h("span", { class: "atl-r-imp atl-l-len", text: ref.kind === "carousel" ? `${ref.slides} sl.` : "" }),
      h("span", { class: "atl-r-date" })
    );
  }

  /** The words of a record that a search found, each leading to its moment. */
  private saidNode(ref: Ref): HTMLElement | null {
    const said = (this.found?.matches.get(ref.id) ?? []).filter((match) => match.kind !== "one_line");
    if (!said.length) return null;
    return h<HTMLElement>(
      "ul",
      { class: "atl-l-said", "data-of": ref.id },
      said.map(({ text, place }) => {
        const at = place.t?.length ? clock(place.t[0]) : place.slide?.length ? `slide ${place.slide[0]}` : "";
        return h("li", null, h("a", { class: "atl-l-go", href: creativeHref(ref.id, place) }, at ? h("span", { class: "atl-l-at", text: at }) : null, text));
      })
    );
  }

  private renderLedger() {
    const { rows } = this.host;
    for (const ref of this.refs) if (!this.rowEl.has(ref.id)) this.rowEl.set(ref.id, this.rowNode(ref));
    for (const id of [...this.rowEl.keys()]) if (!this.byId.has(id)) this.rowEl.delete(id);
    rows.textContent = "";
    // A search is read best match first; the rest of the time the ledger follows the sheet.
    const parts = this.found ? [{ name: "found, best match first", list: [...this.found.matches.keys()].flatMap((id) => this.byId.get(id) ?? []) }] : this.groups;
    this.sections = parts.map(({ name, list }) => {
      const el = h(
        "section",
        { class: "atl-sec" },
        h("h2", { class: "atl-sec-head" }, h("span", { class: "atl-sec-name", text: name }), h("span", { class: "atl-sec-n", text: list.length })),
        list.flatMap((ref) => [this.rowEl.get(ref.id)!, this.saidNode(ref)])
      );
      rows.append(el);
      return { list, el };
    });
    rows.scrollTop = 0;
    if (this.view === "index") this.showRowPictures();
  }

  private showRowPictures() {
    for (const img of $$<HTMLImageElement>(".atl-r-pic img[data-src]", this.host.rows)) {
      img.loading = "lazy";
      img.src = img.dataset.src!;
      img.removeAttribute("data-src");
    }
  }

  // ---- the chosen reference: what it is, and what it is tied to and why -------------

  private tiesOf(ref: Ref): Tie[] {
    return this.refs
      .filter((other) => other !== ref && other.role !== null && this.isLit(other.id))
      .map((other) => ({ other, score: lookScore(ref, other) + (ref.user === other.user ? 3 : 0) + seeded(other.id + ref.id) * 0.4 }))
      .filter((entry) => entry.score >= 3)
      .sort((a, b) => b.score - a.score)
      .slice(0, TIES)
      .map(({ other }) => ({ ref: other, why: whyLook(ref, other) }));
  }

  private tieList(ties: Tie[]): HTMLElement {
    return h<HTMLElement>(
      "ol",
      { class: "atl-ties" },
      ties.map((tie, k) => {
        const a = h<HTMLElement>(
          "a",
          { class: "atl-tie", href: creativeHref(tie.ref.id) },
          h("span", { class: "atl-tie-k atl-numeral", "aria-hidden": "true", text: k + 1 }),
          h("span", { class: "atl-tie-pic" }, tie.ref.thumb ? h("img", { src: tie.ref.thumb, alt: "", loading: "lazy", width: tie.ref.w, height: tie.ref.h }) : null),
          h("span", { class: "atl-tie-text" }, h("span", { class: "atl-tie-t", lang: tie.ref.lang, text: tie.ref.title }), h("span", { class: "atl-tie-why", text: tie.why }))
        );
        const flash = (on: boolean) => this.printEl.get(tie.ref.id)?.classList.toggle("is-pointed", on);
        for (const event of ["mouseenter", "focus"]) a.addEventListener(event, () => flash(true));
        for (const event of ["mouseleave", "blur"]) a.addEventListener(event, () => flash(false));
        return h("li", null, a);
      })
    );
  }

  // Under its row in the ledger, or, when the ledger is put away or the screen
  // is a phone, on the sheet under the line of prints it stands in.
  private placeEntry() {
    const { sheet, rows, onEntry } = this.host;
    for (const el of [...$$(".atl-entry", rows), ...$$(".atl-pan-ties, .atl-ctie", sheet)]) el.remove();
    for (const el of $$(".atl-cprint.is-tied", sheet)) el.classList.remove("is-tied");
    const ref = this.selected ? this.byId.get(this.selected) : undefined;
    if (!ref) return onEntry(null, null);
    const ties = this.tiesOf(ref);
    // The tied prints carry the same number on the sheet as in the list.
    ties.forEach((tie, k) => {
      const print = this.printEl.get(tie.ref.id)!;
      print.classList.add("is-tied");
      print.append(h("span", { class: "atl-ctie atl-numeral", "aria-hidden": "true", text: k + 1 }));
    });
    const slot = h<HTMLElement>("div", { class: "atl-entry-acts" });
    const box = h<HTMLElement>("div", { class: "atl-entry" }, h("p", { class: "atl-entry-facts", text: refFacts(ref) }));
    if (ties.length) box.append(h("p", { class: "atl-entry-label", text: "tied to" }), this.tieList(ties));
    box.append(slot);
    if (this.view !== "index" && (isPhone() || this.host.isAway())) {
      const print = this.printEl.get(ref.id)!;
      let last: Element = print;
      for (let next = print.nextElementSibling; next instanceof HTMLElement && next.matches(".atl-cprint") && Math.abs(next.offsetTop - print.offsetTop) < 4; next = next.nextElementSibling) last = next;
      last.after(h("div", { class: "atl-pan-ties atl-csheet-ties" }, h("div", { class: "atl-pan-ties-head" }, h("p", { class: "atl-pan-ties-title", text: ref.line })), box));
      return onEntry(ref, slot);
    }
    if (!this.isLit(ref.id)) return onEntry(null, null);
    this.rowEl.get(ref.id)!.after(box);
    onEntry(ref, slot);
  }

  // ---- pointing and choosing ------------------------------------------------------

  point(id: string | null, from?: "ledger") {
    if (this.pointed === id) return;
    if (this.pointed) for (const el of [this.printEl.get(this.pointed), this.rowEl.get(this.pointed)]) el?.classList.remove("is-pointed");
    this.pointed = id;
    const row = id ? this.rowEl.get(id) : undefined;
    if (!id || !row) return;
    this.printEl.get(id)!.classList.add("is-pointed");
    row.classList.add("is-pointed");
    if (from === "ledger" || isPhone() || this.view === "index" || row.hidden || !row.isConnected || this.host.isAway()) return;
    const { rows } = this.host;
    const top = row.offsetTop - rows.offsetTop;
    if (top < rows.scrollTop + 34 || top + row.offsetHeight > rows.scrollTop + rows.clientHeight - 10) rows.scrollTop = Math.max(0, top - rows.clientHeight * 0.3);
  }

  select(id: string | null) {
    const { sheet, rows } = this.host;
    if (this.selected) for (const el of [this.printEl.get(this.selected), this.rowEl.get(this.selected)]) el?.classList.remove("is-selected");
    this.selected = id;
    const print = id ? this.printEl.get(id) : undefined;
    const row = id ? this.rowEl.get(id) : undefined;
    if (print) {
      print.classList.add("is-selected");
      for (const el of $$(".atl-cprint[tabindex='0']", sheet)) el.tabIndex = -1;
      print.tabIndex = 0;
    }
    row?.classList.add("is-selected");
    this.placeEntry();
    if (!id) return;
    if (this.view !== "index" && (isPhone() || this.host.isAway())) {
      // A frame later, when React has put the actions in.
      requestAnimationFrame(() => sheet.querySelector(".atl-pan-ties")?.scrollIntoView({ block: "nearest" }));
    }
    // The ledger brings its line up.
    else if (row && !row.hidden && this.view !== "index") rows.scrollTop = Math.max(0, row.offsetTop - rows.offsetTop - 50);
  }

  private listen() {
    const { sheet, rows, go } = this.host;
    const { signal } = this.off;
    const at = (event: Event, selector: string) => (event.target as Element).closest<HTMLElement>(selector);
    for (const [box, selector, from] of [[sheet, ".atl-cprint", undefined], [rows, ".atl-row", "ledger"]] as const) {
      const over = (event: Event) => {
        const el = at(event, selector);
        if (el) this.point(el.dataset.id!, from);
      };
      box.addEventListener("mouseover", over, { signal });
      box.addEventListener("focusin", over, { signal });
      box.addEventListener("mouseleave", () => this.point(null), { signal });
      box.addEventListener("focusout", (event) => !box.contains(event.relatedTarget as Node | null) && this.point(null), { signal });
      box.addEventListener(
        "click",
        (event) => {
          const link = at(event, "a");
          // The links React draws among the actions look after themselves.
          if (!link || link.closest(".atl-entry-acts") || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          const id = link.matches(".atl-cprint") ? link.dataset.id! : null;
          if (id && this.host.isPicking()) {
            this.host.onPick(id);
            this.select(id);
          }
          // The first click on a print chooses it, the second opens it. A key opens it at once.
          else if (id && event.detail !== 0 && this.selected !== id) this.select(id);
          else go(link.getAttribute("href")!);
        },
        { signal }
      );
    }
    // Arrow keys walk the sheet by position, space chooses, m and p put the owner's marks.
    sheet.addEventListener(
      "keydown",
      (event) => {
        const print = at(event, ".atl-cprint");
        if (!print || event.metaKey || event.ctrlKey || event.altKey) return;
        const id = print.dataset.id!;
        const key = event.key.toLowerCase();
        const act = { m: () => this.host.onMine(this.byId.get(id)!), p: () => this.host.onPick(id), " ": () => this.select(this.selected === id ? null : id) }[key];
        const dir = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
        if (!act && !dir) return;
        event.preventDefault();
        if (act) return act();
        const centre = (el: Element) => {
          const r = el.getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        };
        const [fx, fy] = centre(print);
        let best: HTMLElement | null = null;
        let bestD = Infinity;
        for (const el of $$(this.lit ? ".atl-cprint.is-match" : ".atl-cprint", sheet)) {
          if (el === print) continue;
          const [x, y] = centre(el);
          const along = (x - fx) * dir![0] + (y - fy) * dir![1];
          const d = along + (Math.abs((x - fx) * dir![1]) + Math.abs((y - fy) * dir![0])) * 2.6;
          if (along > 2 && d < bestD) {
            bestD = d;
            best = el;
          }
        }
        if (!best) return;
        print.tabIndex = -1;
        best.tabIndex = 0;
        best.focus();
      },
      { signal }
    );
  }
}
