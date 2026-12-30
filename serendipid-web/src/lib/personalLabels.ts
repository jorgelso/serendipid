// Words for the Life and Style sections. No backend calls here, so client
// and server components can both import it.

export type Params = Promise<Record<string, string | string[] | undefined>>;

export const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? "";

/** A link to the same page with some filters changed; empty values are left out. */
export function withParams(base: string, current: Record<string, string>, change: Record<string, string>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...current, ...change })) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

export const GROUP_LABELS: Record<string, string> = {
  attention: "Attention and the phone",
  habits_time: "Habits and time",
  learning: "Learning",
  body: "Body",
  mind: "Mind and mood",
  relationships: "People",
  presence: "Presence and speech",
  meaning: "Meaning and faith",
  leisure_home: "Leisure and home",
  money_work: "Money and work",
};

export const DECISION_LABELS: Record<string, string> = { core: "Core", keep: "Keep", optional: "Optional", drop: "Left out" };

export const EVIDENCE_LABELS: Record<string, string> = {
  strong: "Strong evidence",
  moderate: "Moderate evidence",
  weak: "Weak evidence",
  none: "No evidence found",
  contradicted: "Evidence against",
  not_applicable: "",
};

export const VERDICT_LABELS: Record<string, string> = {
  supported: "Holds",
  mostly_supported: "Mostly holds",
  mixed: "Mixed evidence",
  overstated: "Stretched",
  unsupported: "No good evidence",
  misattributed: "Wrong source",
  false: "False",
};

/** held, stretched or failed: the three piles the verdicts fall into. */
export function verdictPile(verdict: string): "held" | "stretched" | "failed" {
  if (verdict === "supported" || verdict === "mostly_supported") return "held";
  if (verdict === "mixed" || verdict === "overstated") return "stretched";
  return "failed";
}

export const PILE_STYLE: Record<string, string> = {
  held: "bg-teal-soft text-teal-ink",
  stretched: "bg-yellow-soft text-yellow-ink",
  failed: "bg-coral-soft text-coral-ink",
};

/** Whether the thing a post asks for is worth doing. The order is the order of the filter. */
export const WORTH_LABELS: Record<string, string> = {
  do_as_shown: "Do it as shown",
  do_with_change: "Do it, with one change",
  try_if_you_like: "Try it if you like",
  skip: "Skip it",
  avoid: "Avoid",
  nothing_to_do: "Nothing to do",
};

export const WORTH_STYLE: Record<string, string> = {
  do_as_shown: "bg-teal-soft text-teal-ink",
  do_with_change: "bg-teal-soft text-teal-ink",
  try_if_you_like: "bg-yellow-soft text-yellow-ink",
  skip: "bg-coral-soft text-coral-ink",
  avoid: "bg-coral text-white",
  nothing_to_do: "bg-surface-2 text-ink-muted",
};

export const WORTH_BASIS: Record<string, string> = {
  third: "The practice itself was researched and settled by an independent judge.",
  second: "From the second look at this claim.",
  first: "Rated from the first check's findings, without new research.",
};

export const ACT_LABELS: Record<string, string> = { yes: "Worth doing as the post says", with_changes: "Worth doing, with changes", no: "Not worth doing" };

export const RELEVANCE_LABELS: Record<string, string> = {
  outfit_reference: "Outfits",
  styling_advice: "Advice",
  garment_focus: "One garment",
  brand_shop: "Brands and shops",
  grooming: "Hair and grooming",
  aesthetic_mood: "Mood",
  incidental: "Clothes in passing",
};

/** True for an http or https address. Links written by the research folder are only shown when they are one. */
export function isWebAddress(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
