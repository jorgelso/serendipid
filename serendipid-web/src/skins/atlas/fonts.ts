// The faces of the Atlas web style.
// --font-atl-display names and reads: Special Gothic, whose width is the
// hierarchy (125 for section words, 100 for reading, 82 for dense lists).
// --font-atl-text is the voice of the ledger: Sometype Mono for numbers, dates
// and labels. The picker on /settings draws its specimen with these two.
import { Ancizar_Serif, League_Gothic, Sometype_Mono, Special_Gothic } from "next/font/google";

const gothic = Special_Gothic({ variable: "--font-atl-display", subsets: ["latin", "latin-ext"], axes: ["wdth"] });
const mono = Sometype_Mono({ variable: "--font-atl-text", subsets: ["latin", "latin-ext"], preload: false });
/** Large numerals: counts, days, scores. */
const numeral = League_Gothic({ variable: "--font-atl-numeral", subsets: ["latin"], preload: false });
/** Only where a title or somebody's words are quoted. */
const quote = Ancizar_Serif({ variable: "--font-atl-quote", subsets: ["latin", "latin-ext"], style: ["italic"], preload: false });

export const fontVars = [gothic, mono, numeral, quote].map((face) => face.variable).join(" ");
