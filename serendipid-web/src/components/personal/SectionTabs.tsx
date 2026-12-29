"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The tabs of the Life and Style sections. The first tab is the section's own address. */
export default function SectionTabs({ label, tabs }: { label: string; tabs: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const current = tabs.slice(1).find((tab) => pathname.startsWith(tab.href)) ?? tabs[0];
  return (
    <nav aria-label={label} className="mt-4 mb-6 flex gap-5 overflow-x-auto border-b border-line sm:gap-6">
      {tabs.map((tab) => {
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
