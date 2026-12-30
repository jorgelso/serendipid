"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { currentTab, SECTION_TABS } from "@/skins/nav";

const TABS = SECTION_TABS.creativity.tabs;

export default function CreativityTabs() {
  const pathname = usePathname();
  // Everything under /creativity that is not another tab is the Library or one of its posts.
  const current = currentTab(pathname, TABS);
  return (
    <nav data-ui="tabs" aria-label="Creativity" className="mt-4 mb-6 flex gap-5 sm:gap-6 overflow-x-auto border-b border-line">
      {TABS.map((tab) => {
        const active = tab === current;
        return (
          <Link
            data-ui="tab"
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
