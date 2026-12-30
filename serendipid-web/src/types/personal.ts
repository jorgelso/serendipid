// Shapes of the backend's /personal routes (backend/core/personal.py): the
// Life and Style sections, whose results are made outside the app.

export type PersonalSection = "life" | "style";

export interface PersonalStatus {
  available: boolean;
  documents?: { name: string; title: string; version: string; updated: string }[];
  counts?: Record<string, number>;
  uploads?: { kind: UploadKind; n: number; unread: number }[];
  last_feedback?: string | null;
}

export interface PersonalDocument {
  name: string;
  title: string;
  version: string;
  updated: string;
  body: string;
}

/** The newest thing the owner said about one target. */
export interface Current {
  value: string;
  note: string;
  at: string;
}

export interface NowMark {
  id: string;
  label: string;
  period: "once" | "week";
}

export interface LifeNow {
  version: string;
  phases: { id: string; label: string }[];
  phase: { id: string; label: string; marks: NowMark[]; text: string } | null;
  always: { label: string; text: string }[];
  /** Keyed "<mark id>@<period>", where the period is "once" or an ISO week such as "2026-W53". */
  ticks: Record<string, Current>;
  review: {
    every_days?: number;
    questions?: { id: string; text: string }[];
    decisions?: string[];
    past: { at: string; value: Record<string, string>; note: string }[];
  };
}

export type PracticeDecision = "core" | "keep" | "optional" | "drop";

export interface Practice {
  id: string;
  grp: string;
  decision: PracticeDecision;
  do_this: string;
  changed: string | null;
  evidence: string;
  claims: string[];
  reason: string;
  merged_into: string | null;
  name: string | null;
  effort: string | null;
  kind: string | null;
  posts: string[];
}

export interface AddedPractice {
  id: string;
  grp: string;
  name: string;
  do_this: string;
  why: string;
  evidence: string;
  source: string;
}

export interface LifePractices {
  practices: Practice[];
  added: AddedPractice[];
  choices: Record<string, Current>;
}

export interface CheckedClaim {
  id: string;
  grp: string;
  claim: string;
  acted_on_as: string | null;
  verdict: string;
  finding: string;
  practical: string;
  confidence: string;
  harm: string;
  verified: string | null;
  sources: { url: string; title: string; year: number | null; type: string; says: string; opened: boolean }[];
  posts: string[];
  /** A later, deeper reading of a claim the first check did not accept. */
  second?: SecondLook;
  /** Whether the thing the post asks for is worth doing, whatever came of the claim's wording. */
  worth?: Worth;
}

export type WorthRating = "do_as_shown" | "do_with_change" | "try_if_you_like" | "skip" | "avoid" | "nothing_to_do";

export interface Worth {
  rating: WorthRating;
  /** What the post asks the viewer to do. Empty when only the second look rated it. */
  practice: string | null;
  /** The studied technique closest to it, whatever the post calls it. */
  real_name: string | null;
  change: string | null;
  instead: string | null;
  how: string | null;
  expect: string | null;
  evidence: string | null;
  strength: string | null;
  /** third: the practice itself was researched and judged. second: from the second look. first: rated from the first check's finding. */
  basis: "third" | "second" | "first";
  judge_note: string | null;
  sources: { url: string; title: string; year: number | null; says: string; opened: boolean }[];
}

export interface SecondLook {
  /** What the creator actually said, from the post's own words. */
  said: string;
  extraction_fair: "yes" | "partly" | "no";
  fairer_claim: string;
  verdict: string;
  act: "yes" | "with_changes" | "no";
  /** What is true enough to act on. */
  kernel: string;
  why: string;
  /** Whether an independent judge has settled it. */
  judged: boolean;
  judge_note: string | null;
}

export interface LifeClaims {
  claims: CheckedClaim[];
  creators: { creator: string; claims: number; held: number; stretched: number; failed: number }[];
}

export interface PersonalQuestion {
  id: string;
  heading: string;
  text: string;
  status: "open" | "partly" | "answered";
  /** What was already said in conversation with a research session. */
  recorded: string;
  answer: string | null;
  answered_at: string | null;
  /** Why it is asked. */
  why: string;
  /** Quick answers that fill the box. */
  choices: string[];
  /** general: ships with the app and suits anyone. research: added by a session for this collection. */
  source: "general" | "research";
}

export interface StyleGarment {
  slot: string;
  item: string;
  colour: string | null;
  material: string | null;
  fit: string | null;
}

export interface StyleLook {
  n: number;
  at: string | null;
  wearer: string;
  palette: string[];
  silhouette: string | null;
  formality: number | null;
  season: string | null;
  aesthetic: string[];
  details: string | null;
  garments: StyleGarment[];
  /** What a look worn by one gender gives to outfits for the other. */
  carry?: { audience: Audience; carries: string; translation: string } | null;
}

export interface StyleReference {
  shortcode: string;
  relevance: string;
  wearer: string | null;
  summary: string;
  advice: string[];
  grooming: string | null;
  brands: string[];
  setting_mood: string | null;
  why_saved: string | null;
  sheets: string[];
  username: string | null;
  looks: StyleLook[];
}

export interface StyleReferences {
  references: StyleReference[];
  marks: Record<string, Current>;
}

/** Whose clothes outfits are made from. */
export type Audience = "men" | "women";
export type OutfitsFor = Audience | "both";

export interface OutfitPiece {
  slot: string;
  item: string;
  colour: string;
  hex: string;
  material: string | null;
  fit: string | null;
  /** Number of the piece on the buying list, when it is one. */
  plan: number | null;
  /** True for something the owner already has. */
  owned?: boolean;
  /** Id of that piece on the buying list, when it is one. */
  garment?: string | null;
  /** Shops' own searches for this piece, written by the research folder. */
  buy?: ShopLink[];
  shape: string | null;
  length: string | null;
  width: string | null;
  sleeve: string | null;
  tucked: boolean | null;
  open: boolean | null;
  pattern: string | null;
}

/** A real picture of an outfit, one a research session judged to show it or something close.
 * `web`: a photo found on the web, with the page it comes from. `saved`: a frame of a saved post. */
export interface OutfitPhoto {
  kind: "web" | "saved";
  file: string;
  shortcode: string | null;
  look: number | null;
  /** For a saved post: the outfit is worn by the other gender in it. */
  translated: boolean;
  source_url: string | null;
  site: string;
  title: string | null;
  /** What the picture shows and what differs from the outfit. */
  note: string | null;
}

export type OutfitView = "drawing" | "photos";

export interface Outfit {
  id: string;
  audience: Audience;
  title: string;
  register: string;
  occasion: string;
  weather: string[];
  palette: { name: string; hex: string }[];
  pieces: OutfitPiece[];
  why: string;
  wear: string;
  /** The saved looks it is drawn from. `translated`: worn by the other gender, read for what carries over. */
  sources: { shortcode: string; look: number; translated: boolean; note: string; sheet: string | null }[];
  /** The highest buying-list number among its pieces; 0 when none is from the list. */
  after_piece: number;
  /** Web photos first, then frames of saved posts. Missing on an older backend. */
  photos?: OutfitPhoto[];
}

export interface StyleOutfits {
  outfits: Outfit[];
  marks: Record<string, Current>;
  outfits_for: OutfitsFor;
  /** Drawings or photos, as last chosen. Missing on an older backend. */
  view?: OutfitView;
}

export type UploadKind = "reference" | "own";

export interface StyleUpload {
  id: string;
  kind: UploadKind;
  original_name: string;
  note: string;
  source: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  uploaded_at: string;
  /** When a research session last looked at the picture; null until one has. */
  analysed_at: string | null;
  /** What that session wrote about it. */
  analysis: string;
  mark: string | null;
}

export interface UploadResult {
  name: string;
  id?: string;
  duplicate?: boolean;
  error?: string;
}

export interface FeedbackBody {
  section: PersonalSection;
  kind: "phase" | "tick" | "review" | "practice" | "mark" | "piece" | "answer" | "note" | "outfits_for" | "outfit" | "outfit_view";
  target?: string;
  value?: string;
  note?: string;
}

/** A shop's own search for a garment: the address is opened by the reader, never by the app. */
export interface ShopLink {
  store: string;
  url: string;
}

/** One real product a research session found for a piece of the buying list. */
export interface PieceProduct {
  store: string | null;
  title: string | null;
  url: string;
  price: string | null;
  /** File name of a picture kept in the research folder, when there is one. */
  image: string | null;
  second_hand: boolean;
  /** False when the product was only seen in a search result and its page could not be opened. */
  opened: boolean;
  note: string | null;
  site: string;
}

export interface BuyingPiece {
  id: string;
  n: number;
  title: string;
  /** What to look for. Missing from an older backend, like the two lists below. */
  what?: string | null;
  products?: PieceProduct[];
  links?: ShopLink[];
}

export interface StylePieces {
  pieces: BuyingPiece[];
  found: Record<string, Current>;
}
