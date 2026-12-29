"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import NavDropdown from "./NavDropdown";
import SerendipidMark from "./icons/SerendipidMark";

const LINKS = [
  { href: "/creativity", label: "Creativity" },
  { href: "/chat", label: "Chat" },
  { href: "/boards", label: "Boards" },
  { href: "/study-guides", label: "Study guides" },
];

const GROUPS = [
  {
    label: "Discover",
    links: [
      { href: "/browse", label: "Browse" },
      { href: "/search", label: "Search" },
      { href: "/rediscovery", label: "Rediscover" },
      { href: "/eloquent", label: "Eloquent" },
      { href: "/space", label: "Space" },
    ],
  },
  {
    label: "Analyze",
    links: [
      { href: "/insights", label: "Insights" },
      { href: "/topics", label: "Topics" },
      { href: "/versions", label: "Versions" },
    ],
  },
  { label: "You", links: [{ href: "/life", label: "Life" }, { href: "/style", label: "Style" }] },
];

const ADMIN_LINK = { href: "/admin", label: "Admin" };

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export default function NavBar() {
  const pathname = usePathname();
  const router = useRouter();
  // The path the phone menu was opened on: going to another page closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const menuOpen = openOn === pathname;
  if (pathname === "/login") return null;

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-md">
      <div className="mx-auto max-w-6xl px-5 py-3.5 flex items-center gap-6">
        <Link href="/" className="flex items-center gap-2 shrink-0">
          <SerendipidMark className="w-7 h-7" />
          <span className="font-display font-bold text-xl tracking-tight">Serendipid</span>
        </Link>
        <nav className="hidden lg:flex items-center gap-1">
          {GROUPS.map((group) => (
            <NavDropdown
              key={group.label}
              label={group.label}
              active={group.links.some((link) => isActive(pathname, link.href))}
              links={group.links.map((link) => ({ ...link, isActive: isActive(pathname, link.href) }))}
            />
          ))}
          {LINKS.map((link) => {
            const active = isActive(pathname, link.href);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`px-2.5 min-[1120px]:px-4 py-2 rounded-full text-sm font-bold transition-colors ${
                  active
                    ? "bg-ink text-bg"
                    : "text-ink-muted hover:bg-surface-2 hover:text-ink"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
        <button
          type="button"
          aria-expanded={menuOpen}
          onClick={() => setOpenOn(menuOpen ? null : pathname)}
          className="lg:hidden ml-auto rounded-full border border-line px-4 py-1.5 text-sm font-bold"
        >
          {menuOpen ? "Close" : "Menu"}
        </button>
        <div className="hidden lg:flex ml-auto items-center gap-2">
          <Link
            href={ADMIN_LINK.href}
            className={`px-2.5 min-[1120px]:px-4 py-2 rounded-full text-sm font-bold transition-colors ${
              isActive(pathname, ADMIN_LINK.href)
                ? "bg-ink text-bg"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink"
            }`}
          >
            {ADMIN_LINK.label}
          </Link>
          <button
            type="button"
            onClick={signOut}
            className="px-2.5 min-[1120px]:px-4 py-2 rounded-full text-sm font-bold text-ink-muted hover:bg-surface-2 hover:text-ink transition-colors"
          >
            Sign out
          </button>
        </div>
      </div>
      {menuOpen && (
        <nav className="lg:hidden border-t border-line px-5 py-3 grid grid-cols-2 gap-x-4 max-h-[calc(100dvh-4rem)] overflow-y-auto">
          {[...LINKS, ...GROUPS.flatMap((group) => group.links), ADMIN_LINK].map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpenOn(null)}
              aria-current={isActive(pathname, link.href) ? "page" : undefined}
              className={`py-2.5 text-base font-bold ${isActive(pathname, link.href) ? "text-coral-ink" : "text-ink"}`}
            >
              {link.label}
            </Link>
          ))}
          <button type="button" onClick={signOut} className="py-2.5 text-left text-base font-bold text-ink-muted">
            Sign out
          </button>
        </nav>
      )}
    </header>
  );
}
