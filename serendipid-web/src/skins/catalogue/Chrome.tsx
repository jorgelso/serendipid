"use client";

// The masthead of the Catalogue: the wordmark, five index dividers along the
// top edge, the find field, and under them the cards of the divider that is
// open. On a phone the same index is a drawer pulled up from a bar at the foot
// of the screen. Every link comes from ../nav.ts.
import Form from "next/form";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, use, useEffect, useRef, useState } from "react";
import {
  ADMIN_LINK,
  currentTab,
  HOME_LINK,
  isActive,
  NAV_GROUPS,
  NAV_LINKS,
  SECTION_TABS,
  SETTINGS_LINK,
  type NavLink,
} from "../nav";
import { longDate } from "./text";

export interface MastLine {
  total: number;
  since: string | null;
}

interface Divider {
  key: string;
  name: string;
  cards: NavLink[];
  /** A section of the app with tabs of its own: its cards are those tabs. */
  section: boolean;
}

type Drawer = "archive" | "yours" | "instruments" | "desk";

// Where the app's own groups are filed. A group or a link this file has never
// heard of still gets a place, so a new page shows up without a change here.
const GROUP_DRAWER: Record<string, Drawer> = { Discover: "archive", Analyze: "instruments", You: "yours" };
const MOVED: Record<string, Drawer> = { "/space": "instruments", "/chat": "desk" };

function buildDividers(): Divider[] {
  const drawers: Record<Drawer, NavLink[]> = { archive: [HOME_LINK], yours: [], instruments: [], desk: [] };
  const moved: [Drawer, NavLink][] = [];
  const sections: Divider[] = [];
  const file = (link: NavLink, home: Drawer) => {
    if (MOVED[link.href]) moved.push([MOVED[link.href], link]);
    else drawers[home].push(link);
  };
  for (const link of NAV_LINKS) {
    const section = Object.values(SECTION_TABS).find((candidate) => candidate.root === link.href);
    if (section) sections.push({ key: link.href, name: link.label, cards: section.tabs, section: true });
    else file(link, "yours");
  }
  for (const group of NAV_GROUPS) {
    for (const link of group.links) file(link, GROUP_DRAWER[group.label] ?? "instruments");
  }
  for (const [drawer, link] of moved) drawers[drawer].push(link);
  drawers.desk.push(ADMIN_LINK, SETTINGS_LINK);
  const plain = (key: Drawer, name: string): Divider => ({ key, name, cards: drawers[key], section: false });
  return [plain("archive", "Archive"), ...sections, plain("yours", "Yours"), plain("instruments", "Instruments"), plain("desk", "Desk")];
}

const DIVIDERS = buildDividers();

function placeOf(pathname: string): { open: Divider; card: NavLink | null } {
  for (const divider of DIVIDERS) {
    if (divider.section) {
      if (isActive(pathname, divider.key)) return { open: divider, card: currentTab(pathname, divider.cards) };
      continue;
    }
    const card = divider.cards.find((link) => isActive(pathname, link.href));
    if (card) return { open: divider, card };
  }
  // A page that is none of the cards (one post) names the first divider only.
  return { open: DIVIDERS[0], card: null };
}

/** A line of words too long for the screen is pushed sideways; a mark at its
 * end says there is more, and goes once the end is reached. */
function useSideways(dependency: string) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    const wrap = el?.parentElement;
    if (!el || !wrap) return;
    const see = () => {
      wrap.toggleAttribute("data-more-right", el.scrollWidth - el.clientWidth - el.scrollLeft > 6);
      wrap.toggleAttribute("data-more-left", el.scrollLeft > 6);
    };
    // The current word is brought into view, with a little of what comes before it.
    const current = el.querySelector<HTMLElement>("[aria-current]");
    if (current) {
      const left = current.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
      if (left + current.offsetWidth > el.clientWidth) el.scrollLeft = left - 44;
    }
    see();
    el.addEventListener("scroll", see, { passive: true });
    window.addEventListener("resize", see);
    document.fonts?.ready.then(see).catch(() => {});
    return () => {
      el.removeEventListener("scroll", see);
      window.removeEventListener("resize", see);
    };
  }, [dependency]);
  return ref;
}

/** What the masthead says about the whole catalogue. It arrives when the
 * export has been read; the page does not wait for it. */
function Count({ line }: { line: Promise<MastLine | null> }) {
  const counted = use(line);
  if (!counted) return null;
  const since = counted.since ? longDate(counted.since).replace(/^\d+ /, "") : "";
  return (
    <span>
      {counted.total.toLocaleString("en")} entries{since ? `, kept since ${since}` : ""}.
    </span>
  );
}

export default function Chrome({ line, children }: { line: Promise<MastLine | null>; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // The path the drawer was opened on: going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const drawerOpen = openOn === pathname;
  const pullRef = useRef<HTMLButtonElement>(null);
  const { open, card } = placeOf(pathname);
  const cardsRef = useSideways(`${pathname}|${open.key}`);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpenOn(null);
      pullRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  if (pathname === "/login") return <main className="cat-login">{children}</main>;

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <>
      <a className="cat-skip" href="#cat-main">
        Skip to the page
      </a>
      <header className="cat-mast">
        <Link href="/" className="cat-wordmark">
          Serendipid
        </Link>
        <nav className="cat-dividers" aria-label="Sections of the catalogue">
          <ul className="cat-div-tabs">
            {DIVIDERS.map((divider) => (
              <li key={divider.key}>
                <Link
                  href={divider.cards[0]?.href ?? "/"}
                  className="cat-div-tab"
                  data-here={divider === open ? "" : undefined}
                  aria-current={divider === open ? "true" : undefined}
                >
                  {divider.name}
                </Link>
              </li>
            ))}
          </ul>
          <div className="cat-cards-line">
            <span className="cat-cards-name">{open.name}</span>
            <div className="cat-scroll-wrap">
              <ol ref={cardsRef} className="cat-cards" aria-label={open.name}>
                {open.cards.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} aria-current={link === card ? "page" : undefined}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ol>
            </div>
            <p className="cat-mast-line">
              <Suspense fallback={null}>
                <Count line={line} />
              </Suspense>
              <button type="button" className="cat-key" onClick={signOut}>
                Sign out
              </button>
            </p>
          </div>
        </nav>
        <Form action="/search" className="cat-find" role="search">
          <label htmlFor="cat-find">Find</label>
          <input id="cat-find" name="q" type="search" required placeholder="a subject, a mood, a maker" autoComplete="off" />
        </Form>
      </header>

      <main id="cat-main" className="cat-main" data-route={pathname.split("/")[1] || "home"} tabIndex={-1}>
        {children}
      </main>

      {/* On a phone: the whole index as a drawer, and the bar that pulls it up. */}
      <nav id="cat-index" className="cat-index" aria-label="Index of the catalogue" hidden={!drawerOpen}>
        <p className="cat-index-head">Index</p>
        {DIVIDERS.map((divider) => (
          <section key={divider.key} data-here={divider === open ? "" : undefined}>
            <h2>{divider.name}</h2>
            <ul>
              {divider.cards.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} aria-current={link === card ? "page" : undefined} onClick={() => setOpenOn(null)}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="cat-index-foot">
          <button type="button" className="cat-key" onClick={signOut}>
            Sign out
          </button>
        </p>
      </nav>
      <button
        ref={pullRef}
        type="button"
        className="cat-index-pull"
        aria-controls="cat-index"
        aria-expanded={drawerOpen}
        onClick={() => setOpenOn(drawerOpen ? null : pathname)}
      >
        <b>Index</b>
        <span>{card ? `${open.name}, ${card.label}` : open.name}</span>
        <i>{drawerOpen ? "Close" : "Open"}</i>
      </button>
    </>
  );
}
