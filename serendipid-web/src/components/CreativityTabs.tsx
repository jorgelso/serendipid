"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/creativity", label: "Library" },
  { href: "/creativity/make", label: "Make" },
  { href: "/creativity/projects", label: "Projects" },
  { href: "/creativity/found", label: "Found for you" },
  { href: "/creativity/looks", label: "Looks" },
  { href: "/creativity/style", label: "Style" },
  { href: "/creativity/recommendations", label: "Recommendations" },
  { href: "/creativity/costs", label: "Costs" },
];

export default function CreativityTabs() {
  const pathname = usePathname();
  // Everything under /creativity that is not another tab is the Library or one of its posts.
  const current = TABS.slice(1).find((tab) => pathname.startsWith(tab.href)) ?? TABS[0];
  return (
    <nav aria-label="Creativity" className="mt-4 mb-6 flex gap-5 sm:gap-6 overflow-x-auto border-b border-line">
      {TABS.map((tab) => {
        const active = tab === current;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 pb-2.5 text-sm font-bold transition-colors ${
              active ? "border-ink text-ink" : "border-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
