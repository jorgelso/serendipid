// Every link of the app, in one place. The plain nav bar and every skin's
// shell read this, so a new page shows up in all of them. No server code.

export interface NavLink {
  href: string;
  label: string;
}

export interface NavGroup {
  label: string;
  links: NavLink[];
}

export const HOME_LINK: NavLink = { href: "/", label: "Home" };

/** Shown on their own, outside any group. */
export const NAV_LINKS: NavLink[] = [
  { href: "/creativity", label: "Creativity" },
  { href: "/chat", label: "Chat" },
  { href: "/boards", label: "Boards" },
  { href: "/study-guides", label: "Study guides" },
];

export const NAV_GROUPS: NavGroup[] = [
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

export const ADMIN_LINK: NavLink = { href: "/admin", label: "Admin" };
export const SETTINGS_LINK: NavLink = { href: "/settings", label: "Settings" };

/** Every page a shell must be able to reach, Home first. */
export const ALL_LINKS: NavLink[] = [
  HOME_LINK,
  ...NAV_LINKS,
  ...NAV_GROUPS.flatMap((group) => group.links),
  ADMIN_LINK,
  SETTINGS_LINK,
];

export type SectionKey = "creativity" | "life" | "style";

export interface Section {
  label: string;
  /** The section's own address. Its first tab lives there. */
  root: string;
  tabs: NavLink[];
}

/** The sections that have tabs of their own. Their layouts draw these too. */
export const SECTION_TABS: Record<SectionKey, Section> = {
  creativity: {
    label: "Creativity",
    root: "/creativity",
    tabs: [
      { href: "/creativity", label: "Library" },
      { href: "/creativity/make", label: "Make" },
      { href: "/creativity/projects", label: "Projects" },
      { href: "/creativity/found", label: "Found for you" },
      { href: "/creativity/looks", label: "Looks" },
      { href: "/creativity/style", label: "Style" },
      { href: "/creativity/recommendations", label: "Recommendations" },
      { href: "/creativity/costs", label: "Costs" },
    ],
  },
  life: {
    label: "Life",
    root: "/life",
    tabs: [
      { href: "/life", label: "Now" },
      { href: "/life/plan", label: "Plan" },
      { href: "/life/library", label: "Library" },
      { href: "/life/claims", label: "Checked claims" },
      { href: "/life/questions", label: "Questions" },
    ],
  },
  style: {
    label: "Style",
    root: "/style",
    tabs: [
      { href: "/style", label: "Profile" },
      { href: "/style/outfits", label: "Outfits" },
      { href: "/style/references", label: "References" },
      { href: "/style/uploads", label: "My pictures" },
      { href: "/style/plan", label: "Wardrobe plan" },
      { href: "/style/questions", label: "Questions" },
    ],
  },
};

/** Whether a link is the current page or leads to it. */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The section a path is in, if it is in one. */
export function sectionOf(pathname: string): SectionKey | null {
  const keys = Object.keys(SECTION_TABS) as SectionKey[];
  return keys.find((key) => isActive(pathname, SECTION_TABS[key].root)) ?? null;
}

/** The tab a path belongs to. Everything in a section that is not under
 * another tab belongs to the first one. */
export function currentTab(pathname: string, tabs: NavLink[]): NavLink {
  return tabs.slice(1).find((tab) => pathname.startsWith(tab.href)) ?? tabs[0];
}
