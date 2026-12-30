// An issue is an ISO week of saves. Pure functions, also used in the browser.

export interface Issue {
  year: number;
  no: number;
  /** "21 to 27 December 2026" */
  when: string;
}

const DAY = 86_400_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Hue, saturation and two lightnesses per issue: the first is for light papers,
// the second for dark ones. Each pair was chosen to pass 4.5:1 on every ground
// and panel this style sets words on. Indexed by the number of the week.
const COLOURS: [number, number, number, number][] = [
  [196, 58, 26, 56],
  [8, 62, 34, 69],
  [148, 46, 24, 55],
  [268, 40, 40, 71],
  [34, 72, 25, 55],
  [214, 56, 34, 67],
  [334, 52, 36, 70],
  [172, 54, 22, 55],
  [18, 60, 31, 65],
  [290, 38, 36, 69],
  [88, 46, 23, 55],
  [238, 46, 40, 73],
  [46, 70, 22, 55],
];

export function issueColours(no: number): { light: string; dark: string } {
  const [h, s, light, dark] = COLOURS[no % COLOURS.length];
  return { light: `hsl(${h} ${s}% ${light}%)`, dark: `hsl(${h} ${s}% ${dark}%)` };
}

export function issueOf(date: Date): Issue {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = (day.getUTCDay() + 6) % 7;
  const monday = new Date(day.getTime() - weekday * DAY);
  const sunday = new Date(monday.getTime() + 6 * DAY);
  // The week belongs to the year its Thursday is in.
  const year = new Date(monday.getTime() + 3 * DAY).getUTCFullYear();
  const fourth = new Date(Date.UTC(year, 0, 4));
  const first = fourth.getTime() - ((fourth.getUTCDay() + 6) % 7) * DAY;
  const no = Math.round((monday.getTime() - first) / (7 * DAY)) + 1;

  const [m1, m2] = [MONTHS[monday.getUTCMonth()], MONTHS[sunday.getUTCMonth()]];
  const [y1, y2] = [monday.getUTCFullYear(), sunday.getUTCFullYear()];
  const from = [monday.getUTCDate(), ...(m1 !== m2 ? [m1] : []), ...(y1 !== y2 ? [y1] : [])].join(" ");
  return { year, no, when: `${from} to ${sunday.getUTCDate()} ${m2} ${y2}` };
}

export const sameIssue = (a: Issue, b: Issue) => a.no === b.no && a.year === b.year;

const parse = (value: string | null) => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : new Date(time);
};

/** The day a post was saved; the day it was analysed when that was not kept. */
export function savedOn(post: { date_saved: string | null; analyzed_at: string | null }): Date | null {
  return parse(post.date_saved) ?? parse(post.analyzed_at);
}

const longDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const dayName = (value: string | null) => {
  const date = parse(value);
  return date ? longDay.format(date) : null;
};
