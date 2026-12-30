// The plate of a month, and the ledger with the same saves as a list. It lays
// itself out by measuring (how many prints a panel holds, where a thread can
// pass), so it builds its own elements inside two boxes React gives it.
//
// Two looks of the same month. "category": each panel pins one large print, a
// few of middle size and keeps the rest in a strip that opens. "day": the days
// of the month with their prints between them.
import { $$, h, isPhone, squareUp } from "../lib/dom";
import { boxOf, clearThreads, route, thread, threadLayer, type Box } from "../lib/threads";
import { langCode, MONTH_NAMES, neighbours, no, searchText, seeded, shortDate, shortFacts, splitTitle, weekday, why, wordsMatch, type AtlasPost, type Pick } from "../lib/words";

export type Look = "category" | "day" | "index";

/** What the line under the month's name says. */
export type Count = { kind: "month"; n: number; large: number; days: number } | { kind: "find"; lit: number; inMonth: number };

export interface Picks {
  /** Null while they load. */
  list: Pick[] | null;
  /** Said in place of the reasons, for example when there is no activity yet. */
  note?: string;
}

interface Host {
  plate: HTMLElement;
  rows: HTMLElement;
  isAway: () => boolean;
  /** Goes to the page of a save. */
  open: (id: string) => void;
  onCount: (count: Count) => void;
  /** The chosen save, and the box where its actions go. */
  onEntry: (post: AtlasPost | null, slot: HTMLElement | null) => void;
  /** The box in the head of the recommended panel where the choice of scorer goes. */
  onScorer: (slot: HTMLElement | null) => void;
}

type Kind = "anchor" | "mid" | "tiny" | "rest" | "pick" | "day";

interface Size {
  w: number;
  h: number;
}

interface Tie {
  post: AtlasPost;
  why: string;
  dir: "in" | "out";
}

interface Panel {
  key: string;
  card: string;
  title: string;
  posts: AtlasPost[];
  note: string;
  open: boolean;
  anchor?: AtlasPost;
  cands: AtlasPost[];
  /** Pinned large or in the middle size. */
  large: number;
  rest: AtlasPost[];
  /** How many of the rest the closed strip shows. */
  shown: number;
  bodyEl?: HTMLElement;
  restEl?: HTMLElement | null;
  moreEl?: HTMLButtonElement | null;
}

const PICKS_PINNED = 5;
/** Room a thread keeps around a print. */
const PAD = 7;
/** Past this many things in the way, a thread only looks at those near it. */
const MANY_BOXES = 140;

const newPanel = (key: string, title: string, posts: AtlasPost[] = []): Panel => ({ key, card: "", title, posts, note: "", open: false, cands: [], large: 0, rest: [], shown: 0 });

const sizes = () =>
  isPhone()
    ? { anchor: 184, mid: [98, 94, 94, 100, 108, 118], tiny: 50, rest: 98, pickA: 184, pick: 124, gap: 10 }
    : { anchor: 220, mid: [106, 100, 100, 110, 122, 134], tiny: 52, rest: 106, pickA: 196, pick: 132, gap: 12 };

function sizeOf(p: AtlasPost, kind: Kind, first = false): Size {
  const S = sizes();
  const ratio = p.w / p.h;
  let height =
    kind === "anchor" ? S.anchor
    : kind === "tiny" ? S.tiny
    : kind === "rest" ? S.rest
    : kind === "pick" ? (first ? S.pickA : S.pick)
    : Math.round(S.mid[p.importance ?? 0] * (0.96 + 0.08 * seeded(p.id, 3)));
  let width = Math.round(height * ratio);
  const big = kind === "anchor" || (kind === "pick" && first);
  const most = big ? (isPhone() ? 190 : 264) : kind === "tiny" ? 84 : isPhone() ? 128 : 178;
  if (width > most) {
    width = most;
    height = Math.round(width / ratio);
  }
  return { w: width, h: height };
}

export class Board {
  private month: AtlasPost[] = []; // newest first
  private byId = new Map<string, AtlasPost>();
  private picks: Picks | null = null;
  private look: Look = "category";
  private query = "";
  private selected: string | null = null;
  private pointed: string | null = null;
  private panels: Panel[] = [];
  private pinEl = new Map<string, HTMLAnchorElement>();
  private rowEl = new Map<string, HTMLAnchorElement>();
  private svg: SVGSVGElement | null = null;
  private frame = 0;
  private off = new AbortController();

  constructor(private host: Host) {
    this.listen();
    let width = window.innerWidth;
    let timer = 0;
    window.addEventListener(
      "resize",
      () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          if (window.innerWidth === width) return;
          width = window.innerWidth;
          this.refill();
        }, 120);
      },
      { signal: this.off.signal }
    );
    document.fonts?.ready.then(() => !this.off.signal.aborted && this.refill());
  }

  destroy() {
    this.off.abort();
    cancelAnimationFrame(this.frame);
    this.host.onEntry(null, null);
    this.host.onScorer(null);
    this.host.plate.textContent = "";
    this.host.rows.textContent = "";
  }

  // ---- what the page tells it ---------------------------------------------------

  /** Another month, or the same one with its recommendations. */
  show(month: AtlasPost[], picks: Picks | null) {
    const same = this.month[0]?.id === month[0]?.id && this.month.length === month.length;
    const keep = same ? this.selected : null;
    this.month = month;
    this.picks = picks;
    this.selected = null;
    this.pointed = null;
    this.byId = new Map(month.map((p) => [p.id, p]));
    for (const pick of picks?.list ?? []) {
      this.byId.set(pick.post.id, pick.post);
      if (pick.cause && !this.byId.has(pick.cause.id)) this.byId.set(pick.cause.id, pick.cause);
    }
    this.buildPanels();
    this.renderPlate();
    this.renderLedger();
    this.refill();
    this.applyFind();
    this.host.rows.scrollTop = 0;
    if (keep && this.byId.has(keep)) this.select(keep);
  }

  setLook(look: Look) {
    if (look === this.look) return;
    const drawn = this.look;
    this.look = look;
    if (look === "index") {
      this.showRowPictures();
      this.paintCount();
      this.placeTies();
      return;
    }
    if (drawn !== look) this.renderPlate();
    requestAnimationFrame(() => this.refill());
  }

  find(query: string) {
    this.query = query;
    this.applyFind();
  }

  /** A save was changed or taken away. */
  update(id: string, change: Partial<AtlasPost> | null) {
    if (change) Object.assign(this.byId.get(id) ?? {}, change);
    else this.show(this.month.filter((p) => p.id !== id), this.picks && { ...this.picks, list: this.picks.list?.filter((pick) => pick.post.id !== id) ?? null });
  }

  /** Lays the prints out again, after the board changed its width. */
  refill() {
    if (this.look === "index" || !this.host.plate.isConnected) return;
    this.host.plate.classList.toggle("is-one", this.host.plate.clientWidth < 820);
    for (const panel of this.panels) if (this.look === "category" || panel.key === "picks") this.fill(panel);
    this.markMatches();
    this.afterLayout();
  }

  // ---- which saves hang in which panel --------------------------------------------

  private get list(): Pick[] {
    return this.picks?.list ?? [];
  }

  private buildPanels() {
    const counts = new Map<string, number>();
    for (const p of this.month) for (const category of p.categories) counts.set(category, (counts.get(category) ?? 0) + 1);
    const n = this.month.length;
    const most = n >= 70 ? 5 : n >= 28 ? 4 : n >= 12 ? 3 : n >= 5 ? 2 : 1;
    const names = [...counts].sort((a, b) => b[1] - a[1]).slice(0, most).map(([category]) => category);
    const panels = names.map((name) => newPanel(name, name));
    const loose = newPanel("loose", "the rest of the month");
    const pickIds = new Set(this.list.map((pick) => pick.post.id));
    const causes = new Set(this.list.flatMap((pick) => pick.cause?.id ?? []));
    for (const p of this.month) {
      if (pickIds.has(p.id)) continue; // a pick is pinned once, with the picks
      // Of the panels a save could hang in, the emptiest takes it.
      const mine = p.categories.filter((category) => names.includes(category)).map((category) => panels[names.indexOf(category)]);
      (mine.sort((a, b) => a.posts.length - b.posts.length)[0] ?? loose).posts.push(p);
    }
    const live = [...panels, loose].filter((panel) => panel.posts.length);
    live.forEach((panel, i) => {
      panel.card = String(i + 1);
      const byWeight = (a: AtlasPost, b: AtlasPost) => (b.importance ?? 0) - (a.importance ?? 0) || b.n - a.n;
      // The anchor is what matters most in the panel, among equals the newest.
      panel.anchor = panel.posts.slice().sort(byWeight)[0];
      // Next in line for the middle size: a save that is the reason for a pick, then by weight.
      panel.cands = panel.posts.filter((p) => p !== panel.anchor).sort((a, b) => Number(causes.has(b.id)) - Number(causes.has(a.id)) || byWeight(a, b));
      panel.note = panel.posts.length === 1 ? "1 save" : `${panel.posts.length} saves`;
    });
    this.panels = live;
    if (this.picks) {
      const picks = newPanel("picks", "recommended for you", this.list.map((pick) => pick.post));
      picks.card = "A";
      picks.note = "from the rest of the archive";
      this.panels = [picks, ...live];
    }
  }

  // ---- a print on the board -------------------------------------------------------

  private pinNode(p: AtlasPost, kind: Kind, size: Size | null, pick?: Pick): HTMLAnchorElement {
    const { head } = splitTitle(p.title);
    const lang = langCode(p.languages);
    const say = pick ? ` Recommended ${pick.verb}${pick.quoted ? ` “${pick.quoted}”` : ""}${pick.after ? ` ${pick.after}` : ""}.` : "";
    const a = h<HTMLAnchorElement>("a", { class: `atl-pin is-${kind}`, href: `/post/${p.id}`, "data-id": p.id, tabindex: "-1", "aria-label": `${head}. By ${p.user}.${say}` });
    const pic = h("span", { class: "atl-pin-pic" });
    if (p.thumb) {
      const img = h<HTMLImageElement>("img", { src: p.thumb, alt: "", loading: "lazy", decoding: "async", width: p.w, height: p.h, draggable: "false" });
      pic.append(kind === "tiny" ? img : squareUp(img));
    }
    if (size) {
      pic.style.width = `${size.w}px`;
      pic.style.height = `${size.h}px`;
      a.style.width = `${kind === "pick" ? Math.max(size.w, 112) : size.w}px`;
    } else {
      pic.style.aspectRatio = `${p.w} / ${p.h}`;
    }
    a.append(pic);
    const title = h("span", { class: "atl-pin-t", lang, text: head });
    const cap = (...kids: (Node | null)[]) => a.append(h("span", { class: "atl-pin-cap", "aria-hidden": "true" }, ...kids));
    if (kind === "anchor") cap(title, h("span", { class: "atl-pin-by", text: p.user }));
    else if (kind === "day") cap(title);
    else if (kind === "pick") cap(title, pick ? h("span", { class: "atl-pin-why" }, `${pick.verb} `, pick.quoted ? h("q", { text: pick.quoted }) : null, pick.after ? ` ${pick.after}` : null) : null);
    else a.append(h("span", { class: "atl-pin-no", "aria-hidden": "true", text: no(p.n) }));
    return a;
  }

  private put(p: AtlasPost, kind: Kind, size: Size | null, pick?: Pick): HTMLAnchorElement {
    const el = this.pinNode(p, kind, size, pick);
    this.pinEl.set(p.id, el);
    if (this.selected === p.id) el.classList.add("is-selected");
    return el;
  }

  // ---- filling a panel: as many prints as its width holds ---------------------------

  private fill(c: Panel) {
    const body = c.bodyEl;
    if (!body) return;
    for (const p of c.posts) this.pinEl.delete(p.id);
    body.textContent = "";
    c.restEl?.remove();
    c.restEl = null;
    c.moreEl = null;
    if (c.key === "picks") return this.fillPicks(c, body);
    const S = sizes();
    const mids = h("div", { class: "atl-pan-mids" });
    const strip = h("div", { class: "atl-pan-strip" });
    body.append(this.put(c.anchor!, "anchor", sizeOf(c.anchor!, "anchor")), mids, strip);
    // The middle size: four to six, fewer where the panel is narrow.
    const width = mids.clientWidth;
    const chosen: { p: AtlasPost; size: Size }[] = [];
    let used = 0;
    let missed = 0;
    for (const p of c.cands) {
      if (chosen.length >= 6 || missed > 4) break;
      const size = sizeOf(p, "mid");
      if (used + size.w + (chosen.length ? S.gap : 0) <= width) {
        chosen.push({ p, size });
        used += size.w + (chosen.length > 1 ? S.gap : 0);
      } else missed++;
    }
    chosen.sort((a, b) => b.p.n - a.p.n);
    for (const { p, size } of chosen) {
      const el = this.put(p, "mid", size);
      el.style.marginTop = `${Math.round(seeded(p.id, 7) * 30)}px`;
      mids.append(el);
    }
    c.large = 1 + chosen.length;
    // The rest: a strip of small prints, as many as one line holds, and a way to the others.
    const inMids = new Set(chosen.map((entry) => entry.p));
    c.rest = c.cands.filter((p) => !inMids.has(p)).sort((a, b) => b.n - a.n);
    if (!c.rest.length) return strip.remove();
    if (c.open) {
      strip.classList.add("is-open");
      c.moreEl = this.moreButton(c, true, h("span", { text: "close the strip" }));
      strip.append(c.moreEl);
      c.restEl = h<HTMLElement>("div", { class: "atl-pan-rest" }, c.rest.map((p) => this.put(p, "rest", sizeOf(p, "rest"))));
      body.after(c.restEl);
      return;
    }
    const small = c.rest.map((p) => sizeOf(p, "tiny"));
    const total = small.reduce((sum, size) => sum + size.w + 5, -5);
    const room = total <= strip.clientWidth ? strip.clientWidth : strip.clientWidth - 96;
    let x = 0;
    c.shown = 0;
    while (c.shown < c.rest.length && x + small[c.shown].w <= room) {
      strip.append(this.put(c.rest[c.shown], "tiny", small[c.shown]));
      x += small[c.shown].w + 5;
      c.shown++;
    }
    const left = c.rest.length - c.shown;
    if (left) {
      c.moreEl = this.moreButton(c, false, h("b", { text: String(left) }), h("span", { class: "atl-pan-more-w", text: "more" }));
      c.moreEl.setAttribute("aria-label", `Open the strip: ${left} more saves in this panel`);
      strip.append(c.moreEl);
    }
  }

  private fillPicks(c: Panel, body: HTMLElement) {
    c.large = 0;
    const drop = isPhone() ? [0, 22, 0, 14, 6] : [0, 22, 4, 30, 12];
    if (!this.picks?.list) {
      // The room the picks will take, so that nothing below moves when they come.
      drop.forEach((top, i) => {
        const pic = h("span", { class: "atl-pin-pic" });
        pic.style.width = `${i ? 74 : 110}px`;
        pic.style.height = `${i ? 132 : 196}px`;
        const blank = h("span", { class: "atl-pin is-pick is-blank" }, pic);
        blank.style.width = "112px";
        blank.style.marginTop = `${top}px`;
        body.append(blank);
      });
      body.append(h("p", { class: "atl-pan-say", text: "Looking through the rest of the archive." }));
      return;
    }
    const pinned = this.list.slice(0, PICKS_PINNED);
    pinned.forEach((pick, i) => {
      const el = this.put(pick.post, "pick", sizeOf(pick.post, "pick", i === 0), pick);
      el.style.marginTop = `${drop[i]}px`;
      body.append(el);
    });
    const rest = this.list.slice(PICKS_PINNED);
    const say = h("div", { class: "atl-pan-say" });
    if (this.picks.note) say.append(this.picks.note);
    else say.append(`${this.list.length > 1 ? "From the rest of the archive, each" : "From the rest of the archive,"} because of something you saved, rated or watched.`);
    if (!this.picks.note && pinned.some((pick) => pick.cause && this.month.includes(this.byId.get(pick.cause.id)!))) say.append(h("span", { class: "atl-only-wide", text: " The thread runs from that save to the pick." }));
    if (rest.length) {
      c.moreEl = this.moreButton(c, c.open, h("span", { text: c.open ? "close the other picks" : `${rest.length} more picks` }));
      say.append(c.moreEl);
    }
    body.append(say);
    if (rest.length && c.open) {
      c.restEl = h<HTMLElement>("div", { class: "atl-pan-rest" }, rest.map((pick) => this.put(pick.post, "pick", sizeOf(pick.post, "pick"), pick)));
      body.after(c.restEl);
    }
  }

  private moreButton(c: Panel, open: boolean, ...kids: Node[]): HTMLButtonElement {
    const button = h<HTMLButtonElement>("button", { type: "button", class: "atl-pan-more", "aria-expanded": String(open) }, ...kids);
    button.addEventListener("click", () => {
      c.open = !c.open;
      this.fill(c);
      this.markMatches();
      this.afterLayout();
      c.moreEl?.focus();
    });
    return button;
  }

  private afterLayout() {
    this.paintCount();
    this.placeTies();
    const { plate } = this.host;
    const first = plate.querySelector<HTMLElement>('.atl-pin[tabindex="0"]') ?? plate.querySelector<HTMLElement>("a.atl-pin");
    if (first) first.tabIndex = 0;
    this.drawSoon();
  }

  private drawSoon() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.drawThreads());
  }

  private panelHead(c: Panel, ...more: Node[]) {
    return h<HTMLElement>(
      "h2",
      { class: "atl-pan-head" },
      h("span", { class: "atl-pan-head-text" }, h("span", { class: "atl-card atl-numeral", text: c.card }), h("span", { class: "atl-pan-name", text: c.title })),
      h("span", { class: "atl-pan-rule", "aria-hidden": "true" }),
      h("span", { class: "atl-pan-n", text: c.note }),
      ...more
    );
  }

  private renderPlate() {
    const { plate } = this.host;
    plate.textContent = "";
    this.pinEl = new Map();
    let scorer: HTMLElement | null = null;
    let k = 0;
    for (const c of this.panels) {
      const isPicks = c.key === "picks";
      if (this.look === "day" && !isPicks) continue;
      const flip = !isPicks && [false, true, true, false, false, true][k % 6];
      c.bodyEl = h<HTMLElement>("div", { class: isPicks ? "atl-pan-picks" : `atl-pan-body${flip ? " is-flip" : ""}` });
      c.restEl = null;
      if (isPicks) scorer = h<HTMLElement>("span", { class: "atl-pan-scorer" });
      plate.append(h("section", { class: `atl-pan${isPicks ? " is-picks" : k % 2 ? " is-low" : ""}`, "data-key": c.key }, this.panelHead(c, ...(scorer && isPicks ? [scorer] : [])), c.bodyEl));
      if (!isPicks) k++;
    }
    if (this.look === "day" && this.month.length) plate.append(this.days());
    if (!this.month.length) plate.append(h("p", { class: "atl-proj-empty", text: "Nothing was saved in this month." }));
    this.svg = threadLayer(plate);
    this.host.onScorer(scorer);
  }

  /** The month as its days, each with its number, and the prints between them. */
  private days(): HTMLElement {
    const box = h<HTMLElement>("section", { class: "atl-lattice", "aria-label": "The month, day by day" });
    let day = "";
    for (const p of this.month) {
      const date = p.saved?.slice(0, 10) ?? "";
      if (date && date !== day) {
        // On the loose plate the month and the year have to be said.
        const far = this.month[0]?.saved?.slice(0, 7) !== this.month.at(-1)?.saved?.slice(0, 7);
        box.append(h("h2", { class: "atl-day" }, h("span", { class: "atl-numeral", text: String(Number(date.slice(8))) }), far ? `${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}` : weekday(date)));
      } else if (!date && day !== "none") {
        box.append(h("h2", { class: "atl-day" }, h("span", { class: "atl-numeral", text: "–" }), "no date"));
      }
      day = date || "none";
      const el = this.put(p, "day", null);
      if (p.importance === 5) el.classList.add("is-large");
      box.append(el);
    }
    return box;
  }

  // ---- the ledger -----------------------------------------------------------------

  private rowNode(p: AtlasPost, c: Panel, pick?: Pick): HTMLAnchorElement {
    const { head, deck } = splitTitle(p.title);
    const title = h<HTMLElement>("span", { class: "atl-r-title", lang: langCode(p.languages) }, h("span", { class: "atl-r-head", text: head }));
    if (deck) title.append(h("span", { class: "atl-r-deck", text: deck }));
    if (pick) title.append(h("span", { class: "atl-r-why", lang: "en" }, `${pick.verb} `, pick.quoted ? h("q", { text: pick.quoted }) : null, pick.after ? ` ${pick.after}` : null));
    return h<HTMLAnchorElement>(
      "a",
      { class: `atl-row${c.anchor === p ? " is-anchor" : ""}`, href: `/post/${p.id}`, "data-id": p.id },
      h("span", { class: "atl-r-no", text: no(p.n) }),
      h("span", { class: "atl-r-pic" }, p.thumb ? h("img", { "data-src": p.thumb, alt: "", width: p.w, height: p.h }) : null),
      title,
      h("span", { class: "atl-r-maker", text: p.user }),
      h("span", { class: "atl-r-cat", text: p.categories.join(", ") }),
      h("span", { class: "atl-r-date", text: shortDate(p.saved) }),
      h("span", { class: "atl-r-imp", text: p.importance ? String(p.importance) : "", title: p.importance ? `Importance ${p.importance} of 5` : null })
    );
  }

  private renderLedger() {
    const { rows } = this.host;
    rows.textContent = "";
    this.rowEl = new Map();
    for (const c of this.panels) {
      if (!c.posts.length) continue;
      const isPicks = c.key === "picks";
      const section = h(
        "section",
        { class: "atl-sec" },
        h("h2", { class: "atl-sec-head" }, h("span", { class: "atl-card atl-numeral", text: c.card }), h("span", { class: "atl-sec-name", text: c.title }), h("span", { class: "atl-sec-n", text: isPicks ? String(c.posts.length) : c.note }))
      );
      const list = isPicks ? c.posts : c.posts.slice().sort((a, b) => b.n - a.n);
      list.forEach((p, i) => {
        const row = this.rowNode(p, c, isPicks ? this.list[i] : undefined);
        this.rowEl.set(p.id, row);
        section.append(row);
      });
      rows.append(section);
    }
    if (this.look === "index") this.showRowPictures();
  }

  private showRowPictures() {
    for (const img of $$<HTMLImageElement>(".atl-r-pic img[data-src]", this.host.rows)) {
      img.loading = "lazy";
      img.src = img.dataset.src!;
      img.removeAttribute("data-src");
    }
  }

  // ---- what a save is tied to, and why ----------------------------------------------

  private tiesOf(p: AtlasPost): Tie[] {
    const out: Tie[] = [];
    for (const pick of this.list) {
      if (!pick.cause) continue;
      const did = pick.verb.replace(/^because\s+/i, "");
      const after = pick.after ? ` ${pick.after}` : "";
      if (pick.post.id === p.id) out.push({ post: pick.cause, why: `${did} it${after}: that is the reason for this pick`, dir: "in" });
      if (pick.cause.id === p.id) out.push({ post: pick.post, why: `recommended because ${did} this one${after}`, dir: "out" });
    }
    const taken = new Set(out.map((tie) => tie.post.id));
    const among = [...this.pinEl.keys()].flatMap((id) => (id === p.id || taken.has(id) ? [] : (this.byId.get(id) ?? [])));
    for (const other of neighbours(p, among, Math.max(0, 3 - out.length))) out.push({ post: other, why: why(p, other), dir: "out" });
    return out.slice(0, 4);
  }

  private flash(id: string, on: boolean) {
    this.pinEl.get(id)?.classList.toggle("is-pointed", on);
  }

  private tieList(list: Tie[]): HTMLElement {
    return h<HTMLElement>(
      "ol",
      { class: "atl-ties" },
      list.map(({ post, why: reason }, k) => {
        const { head } = splitTitle(post.title);
        const a = h<HTMLElement>(
          "a",
          { class: "atl-tie", href: `/post/${post.id}`, "data-id": post.id },
          h("span", { class: "atl-tie-k atl-numeral", "aria-hidden": "true", text: String(k + 1) }),
          h("span", { class: "atl-tie-pic" }, post.thumb ? h("img", { src: post.thumb, alt: "", loading: "lazy", width: post.w, height: post.h }) : null),
          h("span", { class: "atl-tie-text" }, h("span", { class: "atl-tie-t", lang: langCode(post.languages), text: head }), h("span", { class: "atl-tie-why", text: reason }))
        );
        for (const [event, on] of [["mouseenter", true], ["mouseleave", false], ["focus", true], ["blur", false]] as const) a.addEventListener(event, () => this.flash(post.id, on));
        return h("li", null, a);
      })
    );
  }

  /** What stands under the chosen save. Its last box is filled by the page: the actions. */
  private entry(p: AtlasPost): { box: HTMLElement; slot: HTMLElement } {
    const ties = this.tiesOf(p);
    const slot = h<HTMLElement>("div", { class: "atl-entry-do" });
    const box = h<HTMLElement>("div", { class: "atl-entry" }, h("p", { class: "atl-entry-facts", text: shortFacts(p) }));
    if (ties.length) box.append(h("p", { class: "atl-entry-label", text: "tied to" }), this.tieList(ties));
    box.append(slot);
    return { box, slot };
  }

  // Where the words about the chosen save go: into the ledger under its row, or,
  // when the ledger is put away or the screen is a phone, onto the board
  // directly under its panel.
  private placeTies() {
    const { rows, plate, onEntry } = this.host;
    $$(".atl-entry", rows).forEach((el) => el.remove());
    $$(".atl-pan-ties", plate).forEach((el) => el.remove());
    const p = this.selected ? this.byId.get(this.selected) : undefined;
    if (!p) return onEntry(null, null);
    const { box, slot } = this.entry(p);
    const pin = this.pinEl.get(p.id);
    if (pin && this.look !== "index" && (isPhone() || this.host.isAway())) {
      const block = h<HTMLElement>("div", { class: "atl-pan-ties" }, h("div", { class: "atl-pan-ties-head" }, h("p", { class: "atl-pan-ties-title atl-quote", lang: langCode(p.languages), text: splitTitle(p.title).head })), box);
      if (this.look === "day" && pin.classList.contains("is-day")) pin.after(block);
      else (pin.closest(".atl-pan-rest") ?? pin.closest(".atl-pan-body, .atl-pan-picks"))?.after(block);
      return onEntry(p, slot);
    }
    const row = this.rowEl.get(p.id);
    if (!row || row.hidden) return onEntry(null, null);
    row.after(box);
    onEntry(p, slot);
  }

  // ---- threads: from a save to what it is the reason for ------------------------------

  private ends(pin: HTMLElement) {
    const b = boxOf(pin.firstElementChild!, this.host.plate);
    const x = (b.x0 + b.x1) / 2;
    return { pin: { x, y: b.y0 + 1 }, exit: { x, y: b.y0 - PAD - 1.5 } };
  }

  private tieLine(from: HTMLElement, to: HTMLElement, cls: string, boxes: Box[], options: { tag?: number; tagEl?: HTMLElement; still?: boolean }) {
    const a = this.ends(from);
    const b = this.ends(to);
    const near = 180;
    const [x0, x1] = [Math.min(a.exit.x, b.exit.x) - near, Math.max(a.exit.x, b.exit.x) + near];
    const [y0, y1] = [Math.min(a.exit.y, b.exit.y) - near, Math.max(a.exit.y, b.exit.y) + near];
    const inWay = boxes.length > MANY_BOXES ? boxes.filter((r) => r.x1 > x0 && r.x0 < x1 && r.y1 > y0 && r.y0 < y1) : boxes;
    const way = route(a.exit, b.exit, inWay);
    return thread(this.svg!, [a.pin, ...way, b.pin], cls, { tag: options.tag, tagAt: options.tagEl ? this.ends(options.tagEl).pin : null, still: options.still });
  }

  private drawThreads() {
    const { plate } = this.host;
    if (!this.svg) return;
    clearThreads(this.svg);
    $$(".atl-pin.is-tied", plate).forEach((el) => el.classList.remove("is-tied"));
    if (isPhone() || this.look === "index") return;
    this.svg.setAttribute("width", String(plate.clientWidth));
    this.svg.setAttribute("height", String(plate.clientHeight));
    const boxes = $$(".atl-pin, .atl-pan-head-text, .atl-pan-n, .atl-pan-scorer, .atl-pan-more, .atl-pan-say, .atl-pan-ties, .atl-day", plate).map((el) => boxOf(el, plate, PAD));
    const chosen = this.selected ? this.pinEl.get(this.selected) : undefined;
    if (chosen) {
      // A chosen save shows its own threads and nothing else, each numbered as in the ledger.
      this.tiesOf(this.byId.get(this.selected!)!).forEach((tie, k) => {
        const other = this.pinEl.get(tie.post.id);
        if (!other) return;
        other.classList.add("is-tied");
        this.tieLine(tie.dir === "in" ? other : chosen, tie.dir === "in" ? chosen : other, "is-live", boxes, { tag: k + 1, tagEl: other });
      });
      return;
    }
    // At rest: only the threads that say why a pick is here.
    for (const pick of this.list) {
      const from = pick.cause && this.pinEl.get(pick.cause.id);
      const to = this.pinEl.get(pick.post.id);
      if (!from || !to) continue;
      const g = this.tieLine(from, to, "is-rest", boxes, { still: true });
      g.dataset.a = pick.cause!.id;
      g.dataset.b = pick.post.id;
    }
    this.lightRest();
  }

  private lightRest() {
    if (!this.svg) return;
    const threads = $$<SVGGElement>("g.atl-thread.is-rest", this.svg);
    const mine = (g: SVGGElement) => !!this.pointed && (g.dataset.a === this.pointed || g.dataset.b === this.pointed);
    const any = threads.some(mine);
    for (const g of threads) {
      g.classList.toggle("is-live", mine(g));
      g.classList.toggle("is-quiet", any && !mine(g));
    }
  }

  // ---- pointing and choosing ------------------------------------------------------------

  private point(id: string | null, from?: "board" | "ledger") {
    const { plate, rows } = this.host;
    if (this.pointed === id) return;
    if (this.pointed) {
      this.pinEl.get(this.pointed)?.classList.remove("is-pointed");
      this.rowEl.get(this.pointed)?.classList.remove("is-pointed");
      $$(".atl-pan-more.is-pointed", plate).forEach((el) => el.classList.remove("is-pointed"));
    }
    this.pointed = id;
    this.lightRest();
    if (!id) return;
    const pin = this.pinEl.get(id);
    if (pin) pin.classList.add("is-pointed");
    // It is in a closed strip.
    else this.panels.find((c) => c.posts.some((p) => p.id === id))?.moreEl?.classList.add("is-pointed");
    const row = this.rowEl.get(id);
    if (!row) return;
    row.classList.add("is-pointed");
    if (from === "ledger" || isPhone() || this.look === "index" || this.host.isAway()) return;
    const top = row.offsetTop - rows.offsetTop;
    if (top < rows.scrollTop + 30 || top + row.offsetHeight > rows.scrollTop + rows.clientHeight - 10) rows.scrollTop = Math.max(0, top - rows.clientHeight * 0.3);
  }

  select(id: string | null) {
    const { plate, rows } = this.host;
    if (this.selected) {
      this.pinEl.get(this.selected)?.classList.remove("is-selected");
      this.rowEl.get(this.selected)?.classList.remove("is-selected");
    }
    this.selected = id;
    const pin = id ? this.pinEl.get(id) : undefined;
    const row = id ? this.rowEl.get(id) : undefined;
    if (pin) {
      pin.classList.add("is-selected");
      $$(".atl-pin[tabindex='0']", plate).forEach((el) => (el.tabIndex = -1));
      pin.tabIndex = 0;
    }
    row?.classList.add("is-selected");
    this.placeTies();
    if (row && !isPhone() && !this.host.isAway()) rows.scrollTop = Math.max(0, row.offsetTop - rows.offsetTop - 60);
    if (id && isPhone()) plate.querySelector(".atl-pan-ties")?.scrollIntoView({ block: "nearest" });
    this.drawSoon();
  }

  private listen() {
    const { plate, rows, open } = this.host;
    const { signal } = this.off;
    const at = (event: Event, selector: string) => (event.target as Element).closest<HTMLElement>(selector);
    const newTab = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
    for (const [box, selector, from] of [[plate, "a.atl-pin", "board"], [rows, ".atl-row", "ledger"]] as const) {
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
          const link = at(event, `${selector}, .atl-tie`);
          if (!link) {
            if (box === plate && !at(event, "button, a, input, .atl-pan-ties, .atl-pan-scorer")) this.select(null);
            return;
          }
          if (newTab(event)) return;
          event.preventDefault();
          // The first click on a print chooses it, the second opens it. A key opens it at once.
          if (link.matches("a.atl-pin") && event.detail !== 0 && this.selected !== link.dataset.id) this.select(link.dataset.id!);
          else open(link.dataset.id!);
        },
        { signal }
      );
    }
    // Arrow keys walk the plate by position, space chooses, Enter opens.
    plate.addEventListener(
      "keydown",
      (event) => {
        const pin = at(event, "a.atl-pin");
        if (!pin) return;
        if (event.key === " ") {
          event.preventDefault();
          return this.select(this.selected === pin.dataset.id ? null : pin.dataset.id!);
        }
        const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!dir) return;
        event.preventDefault();
        const centre = (el: HTMLElement) => {
          const r = el.firstElementChild!.getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        };
        const [fx, fy] = centre(pin);
        let best: HTMLElement | null = null;
        let bestD = Infinity;
        for (const el of $$("a.atl-pin", plate)) {
          if (el === pin) continue;
          const [x, y] = centre(el);
          const along = (x - fx) * dir[0] + (y - fy) * dir[1];
          const d = along + Math.abs((x - fx) * dir[1] + (y - fy) * dir[0]) * 2.4;
          if (along > 2 && d < bestD) {
            bestD = d;
            best = el;
          }
        }
        if (!best) return;
        pin.tabIndex = -1;
        best.tabIndex = 0;
        best.focus();
      },
      { signal }
    );
  }

  // ---- find: what does not match goes dim, nothing leaves the page -------------------------

  private matches = (p: AtlasPost | undefined) => !this.query || (!!p && wordsMatch(searchText(p), this.query));

  private markMatches() {
    this.host.plate.classList.toggle("is-filtering", !!this.query);
    for (const [id, el] of this.pinEl) el.classList.toggle("is-match", this.matches(this.byId.get(id)));
    for (const c of this.panels) {
      const word = c.open ? null : c.moreEl?.querySelector(".atl-pan-more-w");
      if (word) word.textContent = this.query ? `more, ${c.rest.slice(c.shown).filter(this.matches).length} lit` : "more";
    }
  }

  private paintCount() {
    const n = this.month.length;
    if (this.query) {
      const lit = this.look === "index" ? 0 : [...this.pinEl.values()].filter((el) => el.classList.contains("is-match")).length;
      return this.host.onCount({ kind: "find", lit, inMonth: this.month.filter(this.matches).length });
    }
    const days = new Set(this.month.map((p) => p.saved?.slice(0, 10) ?? "")).size;
    this.host.onCount({ kind: "month", n, large: this.panels.reduce((sum, c) => sum + c.large, 0), days });
  }

  private applyFind() {
    this.markMatches();
    for (const [id, row] of this.rowEl) row.hidden = !this.matches(this.byId.get(id));
    for (const section of $$(".atl-sec", this.host.rows)) section.hidden = !section.querySelector(".atl-row:not([hidden])");
    this.paintCount();
    this.placeTies();
  }
}
