"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ADMIN_LINK,
  ALL_LINKS,
  currentTab,
  HOME_LINK,
  isActive,
  NAV_GROUPS,
  NAV_LINKS,
  SECTION_TABS,
  sectionOf,
  SETTINGS_LINK,
  type NavLink,
  type SectionKey,
} from "../nav";
import type { Issue } from "./issue";

// The paper each department is printed on. Newsprint is the front of the book;
// espresso is for looking; cream is for the owner's own pages and for reading.
const PAPERS: Record<string, string> = {
  rediscovery: "aged",
  creativity: "espresso",
  boards: "cream",
  "study-guides": "cream",
  life: "cream",
  style: "cream",
  chat: "cream",
  space: "instrument",
  insights: "instrument",
  topics: "instrument",
  versions: "instrument",
};
const CREAM_TABS = ["/creativity/make", "/creativity/projects", "/creativity/costs"];

function paperOf(pathname: string, department: string): string {
  if (CREAM_TABS.some((path) => pathname.startsWith(path))) return "cream";
  return PAPERS[department] ?? "newsprint";
}

/** Which page of a department this is: a tab's own name, or "detail". */
function pageOf(pathname: string): string {
  const [department, second] = pathname.split("/").slice(1);
  if (!second) return "front";
  const tabs = SECTION_TABS[department as SectionKey]?.tabs ?? [];
  const known = tabs.some((tab) => tab.href === `/${department}/${second}`) || ["manual", "overrides"].includes(second);
  return known && pathname.split("/").length === 3 ? second : known ? `${second}-detail` : "detail";
}

// In the running head, always in the same places.
const HEAD_LINKS = ["/browse", "/creativity", "/chat", "/boards", "/study-guides", "/life", "/style"]
  .map((href) => ALL_LINKS.find((link) => link.href === href))
  .filter((link): link is NavLink => link !== undefined);

const sectionAt = (href: string) => (Object.keys(SECTION_TABS) as SectionKey[]).find((key) => SECTION_TABS[key].root === href);

function Entry({ link, pathname, onGo }: { link: NavLink; pathname: string; onGo: () => void }) {
  const section = sectionAt(link.href);
  const inSection = section !== undefined && sectionOf(pathname) === section;
  return (
    <li className="per-entry">
      <Link href={link.href} onClick={onGo} aria-current={isActive(pathname, link.href) && !inSection ? "page" : undefined}>
        {link.label}
      </Link>
      {section && (
        <ul className="per-entry-tabs">
          {SECTION_TABS[section].tabs.map((tab) => (
            <li key={tab.href}>
              <Link href={tab.href} onClick={onGo} aria-current={inSection && currentTab(pathname, SECTION_TABS[section].tabs) === tab ? "page" : undefined}>
                {tab.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Contents({ pathname, issue, onClose }: { pathname: string; issue: Issue; onClose: () => void }) {
  const router = useRouter();
  const sheet = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") return onClose();
    if (event.key !== "Tab" || !sheet.current) return;
    // The dialog keeps the focus until it is closed.
    const stops = [...sheet.current.querySelectorAll<HTMLElement>("a[href], button, input")];
    const [first, last] = [stops[0], stops[stops.length - 1]];
    const at = document.activeElement;
    if (event.shiftKey && (at === first || at === sheet.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && at === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function signOut() {
    setLeaving(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    onClose();
    router.replace("/login");
    router.refresh();
  }

  const [creativity, ...rest] = NAV_LINKS;
  const [discover, analyze, ...others] = NAV_GROUPS;
  const entry = (link: NavLink) => <Entry key={link.href} link={link} pathname={pathname} onGo={onClose} />;

  return (
    <div className="per-sheet" ref={sheet} role="dialog" aria-modal="true" aria-labelledby="per-contents" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="per-sheet-head">
        <h2 id="per-contents">Contents</h2>
        <p>
          No. {issue.no}, {issue.when}
        </p>
        <button type="button" onClick={onClose} className="per-close">
          Close
        </button>
      </div>
      <Find className="per-sheet-find" onGo={onClose} />
      <nav aria-label="All pages" className="per-toc">
        <ul className="per-toc-front">
          {entry(HOME_LINK)}
          {discover?.links.map(entry)}
        </ul>
        <ul>{creativity && entry(creativity)}</ul>
        <ul>{others.flatMap((group) => group.links).map(entry)}</ul>
        <ul>
          {rest.map(entry)}
          {analyze?.links.map(entry)}
        </ul>
      </nav>
      <ul className="per-toc-foot">
        {[ADMIN_LINK, SETTINGS_LINK].map((link) => (
          <li key={link.href}>
            <Link href={link.href} onClick={onClose} aria-current={isActive(pathname, link.href) ? "page" : undefined}>
              {link.label}
            </Link>
          </li>
        ))}
        <li>
          <button type="button" onClick={signOut} disabled={leaving}>
            {leaving ? "Signing out…" : "Sign out"}
          </button>
        </li>
      </ul>
    </div>
  );
}

/** The search field of the running head: Enter opens the Search page. */
function Find({ className, onGo }: { className: string; onGo?: () => void }) {
  const router = useRouter();
  function search(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const words = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (!words) return;
    onGo?.();
    router.push(`/search?q=${encodeURIComponent(words)}`);
  }
  return (
    <form role="search" className={className} onSubmit={search}>
      <input type="search" name="q" aria-label="Search what you saved" placeholder="Search what you saved" autoComplete="off" />
    </form>
  );
}

export default function Frame({ issue, children }: { issue: Issue; children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const department = pathname.split("/")[1] || "home";

  if (pathname === "/login") {
    return (
      <main className="per-app" data-paper="newsprint" data-dept="login">
        {children}
      </main>
    );
  }

  function close() {
    setOpen(false);
    opener.current?.focus({ preventScroll: true });
  }

  return (
    <div className="per-app" data-paper={paperOf(pathname, department)} data-dept={department} data-page={pageOf(pathname)}>
      <a href="#per-main" className="per-skip">
        Skip to the page
      </a>
      <header className="per-head">
        <Link href="/" className="per-name" aria-current={pathname === "/" ? "page" : undefined}>
          Serendipid
        </Link>
        <button ref={opener} type="button" className="per-open" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          Contents
        </button>
        <Find className="per-find" />
        <nav aria-label="Main" className="per-links">
          {HEAD_LINKS.map((link) => (
            <Link key={link.href} href={link.href} aria-current={isActive(pathname, link.href) ? "page" : undefined}>
              {link.label}
            </Link>
          ))}
        </nav>
        <Link href="/" className="per-no" title={issue.when}>
          No. {issue.no}
        </Link>
      </header>
      {open && <Contents pathname={pathname} issue={issue} onClose={close} />}
      <main id="per-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
