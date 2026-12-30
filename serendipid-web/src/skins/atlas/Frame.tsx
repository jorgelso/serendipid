"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, use, useEffect, useRef, useState } from "react";
import { useWish } from "@/lib/useWish";
import { ALL_LINKS, currentTab, HOME_LINK, isActive, SECTION_TABS, sectionOf, type NavLink, type SectionKey } from "../nav";
import type { PlateCounts } from "./server/counts";
import { TopSlots, Trail, type Place } from "./TopLine";

// Pages for looking lie on the dark board. Every other page is work, and is a
// pale sheet lying on it. A new page is a sheet until it is named here.
const BOARD = [
  /^\/$/,
  /^\/(post|rediscovery|boards|study-guides|space)(\/|$)/,
  /^\/creativity$/,
  /^\/creativity\/(looks|style|recommendations|found)$/,
  /^\/creativity\/projects\/./,
  /^\/creativity\/(?!make|projects|costs|manual)[^/]+$/,
  /^\/style$/,
  /^\/style\/(outfits|references|uploads)$/,
];
// One guide is a document to read, not a wall to look at.
const SHEET = [/^\/study-guides\/./];
// Pages that fill the window themselves.
const FULL = [/^\/space$/, /^\/chat$/, /^\/versions$/];

const matches = (list: RegExp[], pathname: string) => list.some((pattern) => pattern.test(pathname));

const linkTo = (href: string) => ALL_LINKS.find((link) => link.href === href);
const links = (...hrefs: string[]) => hrefs.flatMap((href) => linkTo(href) ?? []);

/** The plate's columns, each with one or two groups. */
const COLUMNS: { word: string; links: NavLink[] }[][] = [
  [{ word: "the archive", links: [HOME_LINK, ...links("/browse", "/search", "/rediscovery", "/eloquent")] }],
  [
    { word: "creativity", links: SECTION_TABS.creativity.tabs },
    { word: "you", links: links("/life", "/style") },
  ],
  [
    { word: "reading it", links: links("/insights", "/space", "/topics", "/versions") },
    { word: "keeping", links: links("/boards", "/study-guides", "/chat") },
  ],
  [{ word: "the machine", links: links("/admin", "/settings") }],
];
// A page added to nav.ts later stands with the archive until it is given a place.
const placed = new Set(COLUMNS.flat().flatMap((group) => group.links.map((link) => link.href)));
COLUMNS[0][0].links.push(...ALL_LINKS.filter((link) => !placed.has(link.href)));
const NUMBERED = COLUMNS.flat().flatMap((group) => group.links.map((link) => link.href));

/** A longer name is set narrower, to stay in its column. */
const LONG_WORD = 13;

/** What a section is for, where there is nothing to count. */
const SAY: Record<string, string> = {
  "/insights": "what comes back",
  "/versions": "what needs another look",
  "/chat": "talk with the archive",
  "/creativity/found": "this week's finds",
  "/creativity/looks": "looks that come back",
  "/creativity/style": "saves on clothes",
  "/creativity/recommendations": "things to look up",
  "/creativity/costs": "what the analysis cost",
  "/admin": "imports and repairs",
  "/settings": "the web style",
};

function Row({ href, label, here, counts, tabs, onGo }: { href: string; label: string; here: string; counts: PlateCounts | null; tabs?: NavLink[]; onGo: () => void }) {
  const { wish } = useWish();
  const [count, unit] = href === "/creativity/make" ? [wish.posts.length, "chosen for an idea"] : (counts?.links[href] ?? [null, SAY[href] ?? ""]);
  return (
    <li>
      <Link href={href} className={tabs ? "atl-ip-row has-tabs" : "atl-ip-row"} aria-current={NUMBERED.includes(here) && here === href ? "page" : undefined} onClick={onGo}>
        <span className="atl-ip-k" aria-hidden>
          {String(NUMBERED.indexOf(href) + 1).padStart(2, "0")}
        </span>
        <span className={label.length > LONG_WORD ? "atl-ip-w is-long" : "atl-ip-w"}>{label.toLowerCase()}</span>
        <span className="atl-ip-n atl-numeral">{count === null ? "" : count.toLocaleString("en")}</span>
        {!tabs && <span className="atl-ip-u">{unit}</span>}
      </Link>
      {tabs && (
        <p className="atl-ip-tabs">
          {tabs.map((tab) => (
            <Link key={tab.href} href={tab.href} onClick={onGo}>
              {tab.label.toLowerCase()}
            </Link>
          ))}
        </p>
      )}
    </li>
  );
}

function Plate({ here, counts, onClose, onSignOut }: { here: string; counts: Promise<PlateCounts | null>; onClose: () => void; onSignOut: () => void }) {
  const found = use(counts);
  return (
    <>
      <div className="atl-ip-head">
        <span className="atl-numeral atl-ip-num" aria-hidden>
          {NUMBERED.length}
        </span>
        <h2 className="atl-ip-title">sections</h2>
        <p className="atl-ip-say">{found && `${found.saves.toLocaleString("en")} saves${found.years ? `, ${found.years.join(" to ")}` : ""}`}</p>
      </div>
      <nav className="atl-ip-groups" aria-label="All sections">
        {COLUMNS.map((column, i) => (
          <div key={i} className="atl-ip-col">
            {column.map((group) => (
              <section key={group.word} className="atl-ip-group">
                <h3 className="atl-ip-word">{group.word}</h3>
                <ol className="atl-ip-list">
                  {group.links.map((link) => {
                    const section = SECTION_TABS[link.href.slice(1) as SectionKey];
                    return (
                      <Row key={link.href} {...link} here={here} counts={found} onGo={onClose} tabs={group.word === "you" ? section?.tabs.slice(1) : undefined} />
                    );
                  })}
                </ol>
              </section>
            ))}
            {i === COLUMNS.length - 1 && (
              <button type="button" className="atl-word-btn is-quiet" onClick={onSignOut}>
                sign out
              </button>
            )}
          </div>
        ))}
      </nav>
    </>
  );
}

/** The link of the plate a page belongs to. */
function placeOf(pathname: string): NavLink | undefined {
  const section = sectionOf(pathname);
  if (section === "creativity") return currentTab(pathname, SECTION_TABS.creativity.tabs);
  return ALL_LINKS.filter((link) => isActive(pathname, link.href)).at(-1);
}

function trailOf(pathname: string): Place[] {
  if (pathname === "/") return [["home"]];
  if (pathname.startsWith("/post/")) return [["home", "/"]];
  const section = sectionOf(pathname);
  if (section) {
    const { label, root, tabs } = SECTION_TABS[section];
    const tab = currentTab(pathname, tabs);
    const inside = pathname !== tab.href;
    return [[label.toLowerCase(), root], inside ? [tab.label.toLowerCase(), tab.href] : [tab.label.toLowerCase()]];
  }
  const place = placeOf(pathname);
  return place ? [[place.label.toLowerCase(), place.href]] : [];
}

export default function Frame({ counts, children }: { counts: Promise<PlateCounts | null>; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // The path the plate was opened on: going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const plate = useRef<HTMLDialogElement>(null);
  const [trail, setTrail] = useState<HTMLElement | null>(null);
  const [steps, setSteps] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = plate.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.scrollTop = 0;
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  if (pathname === "/login") {
    return (
      <main className="atl-main" data-atl-ground="board">
        <div className="atl-ground">{children}</div>
      </main>
    );
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  const ground = matches(BOARD, pathname) && !matches(SHEET, pathname) ? "board" : "sheet";
  const close = () => setOpenOn(null);

  return (
    <TopSlots value={{ trail, steps }}>
      <a href="#atl-main" className="atl-skip">
        Skip to the page
      </a>
      <header className="atl-top">
        <Link href="/" className="atl-top-mark" aria-label="Serendipid, home">
          serendipid
        </Link>
        <button type="button" className="atl-top-sections" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpenOn(pathname)}>
          sections
        </button>
        {/* A page's own trail; while there is none, the one its address gives. */}
        <nav className="atl-trail" aria-label="Where you are" ref={setTrail} />
        <nav className="atl-trail" aria-label="Where you are">
          <Trail places={trailOf(pathname)} />
        </nav>
        <div className="atl-top-steps" ref={setSteps} />
      </header>

      <dialog ref={plate} className="atl-iplate" aria-label="Sections of the archive" onClose={close}>
        <div className="atl-top atl-ip-top">
          <span className="atl-top-mark">serendipid</span>
          <button type="button" className="atl-top-sections atl-ip-close" onClick={close}>
            close
          </button>
        </div>
        <Suspense>
          <Plate here={placeOf(pathname)?.href ?? ""} counts={counts} onClose={close} onSignOut={signOut} />
        </Suspense>
      </dialog>

      <main id="atl-main" className="atl-main" data-atl-ground={ground} data-atl-full={matches(FULL, pathname) || undefined}>
        <div className="atl-ground">{children}</div>
      </main>
    </TopSlots>
  );
}
