"use client";

// The slate: a band at the top with the wordmark, and a foot with every section
// on one numbered line. "All sections" opens the whole programme. The links come
// from ../nav.ts.
import Form from "next/form";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import {
  ADMIN_LINK,
  currentTab,
  HOME_LINK,
  isActive,
  NAV_GROUPS,
  NAV_LINKS,
  SECTION_TABS,
  sectionOf,
  SETTINGS_LINK,
  type NavLink,
} from "../nav";
import { roman } from "./roman";
import type { ShellProps } from "../types";

const SECTIONS: NavLink[] = [HOME_LINK, ...NAV_GROUPS.flatMap((group) => group.links), ...NAV_LINKS];
const HOUSE: NavLink[] = [ADMIN_LINK, SETTINGS_LINK];
const SEARCH = "/search";

function tabsOf(href: string): NavLink[] {
  return Object.values(SECTION_TABS).find((section) => section.root === href)?.tabs ?? [];
}

export default function Shell({ children }: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  // The path the programme was opened on: going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;

  if (pathname === "/login") return <main className="scr-login">{children}</main>;

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  const current = (href: string) => (isActive(pathname, href) ? ("page" as const) : undefined);
  const index = SECTIONS.findIndex((link) => isActive(pathname, link.href));
  const section = sectionOf(pathname);
  const tab = section ? currentTab(pathname, SECTION_TABS[section].tabs) : null;
  const close = () => setOpenOn(null);
  const show = () => setOpenOn(pathname);

  return (
    <>
      <a className="scr-skip" href="#scr-main">
        Skip to the page
      </a>
      <header className="scr-top">
        <Link href="/" className="scr-mark">
          Serendipid
        </Link>
        <nav className="scr-house" aria-label="App">
          {HOUSE.map((link) => (
            <Link key={link.href} href={link.href} aria-current={current(link.href)}>
              {link.label}
            </Link>
          ))}
          <button type="button" onClick={signOut}>
            Sign out
          </button>
        </nav>
        <Link href={SEARCH} className="scr-find">
          Search
        </Link>
        <button type="button" className="scr-all" aria-haspopup="dialog" aria-expanded={open} onClick={show}>
          All sections
        </button>
      </header>

      {/* The first part of the address, so that a page can be laid out from CSS. */}
      <main id="scr-main" className="scr-main" data-route={pathname.split("/")[1] || "home"} tabIndex={-1}>
        {children}
      </main>

      <footer className="scr-foot">
        <nav aria-label="Sections">
          <ol className="scr-reel">
            {SECTIONS.map((link, i) => (
              <li key={link.href}>
                <Link href={link.href} aria-current={current(link.href)}>
                  <b aria-hidden="true">{roman(i + 1)}</b>
                  {link.label}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <button type="button" className="scr-now" aria-haspopup="dialog" aria-expanded={open} onClick={show}>
          {index >= 0 && <b aria-hidden="true">{roman(index + 1)}</b>}
          <span>
            {index >= 0 ? SECTIONS[index].label : (HOUSE.find((link) => isActive(pathname, link.href))?.label ?? "All sections")}
          </span>
          {tab && <i>{tab.label}</i>}
        </button>
      </footer>

      {open && (
        <Modal onClose={close} ariaLabel="All sections" panelClassName="scr-sheet">
          <div className="scr-sheet-head">
            <Link href="/" className="scr-mark" onClick={close}>
              Serendipid
            </Link>
            <button type="button" onClick={close}>
              Close
            </button>
          </div>
          <Form action={SEARCH} className="scr-finder" onSubmit={close}>
            <label htmlFor="scr-q">Search your saves</label>
            <input id="scr-q" name="q" type="search" required placeholder="A subject, a mood, a recipe" />
            <button type="submit">Look up</button>
          </Form>
          <nav aria-label="All sections">
            <ol className="scr-sections">
              {SECTIONS.map((link, i) => (
                <li key={link.href}>
                  <b aria-hidden="true">{roman(i + 1)}</b>
                  <div>
                    <Link href={link.href} className="scr-sname" aria-current={current(link.href)} onClick={close}>
                      {link.label}
                    </Link>
                    {tabsOf(link.href).length > 0 && (
                      <p>
                        {tabsOf(link.href)
                          .filter((sub) => sub.href !== link.href)
                          .map((sub) => (
                            <Link key={sub.href} href={sub.href} aria-current={sub === tab ? "page" : undefined} onClick={close}>
                              {sub.label}
                            </Link>
                          ))}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </nav>
          <p className="scr-sheet-house">
            {HOUSE.map((link) => (
              <Link key={link.href} href={link.href} aria-current={current(link.href)} onClick={close}>
                {link.label}
              </Link>
            ))}
            <button type="button" onClick={signOut}>
              Sign out
            </button>
          </p>
        </Modal>
      )}
    </>
  );
}
