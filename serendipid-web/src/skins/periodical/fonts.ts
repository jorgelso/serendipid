// The faces of the Periodical web style. The picker on /settings draws its
// specimen with --font-per-display and --font-per-text.
import localFont from "next/font/local";
import { Ibarra_Real_Nova, League_Gothic, Newsreader } from "next/font/google";

// Mazius Display and Ronzino are not on Google Fonts, so their files are here
// (SIL Open Font License, fonts/OFL-Mazius-Ronzino.txt). Mazius draws its 1
// like a capital I: this family leaves the ten figures out and the stack in
// skin.css takes them from Ibarra Real Nova.
const mazius = localFont({
  src: [
    { path: "./fonts/MaziusDisplay-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/MaziusDisplay-Extraitalic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-per-display",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0000-002F, U+003A-FFFF" }],
});

// The same italic with its figures, for the giant issue number.
const numerals = localFont({
  src: [{ path: "./fonts/MaziusDisplay-Extraitalic.woff2", weight: "400", style: "italic" }],
  variable: "--font-per-numeral",
  preload: false,
  adjustFontFallback: false,
});

const ronzino = localFont({
  src: [
    { path: "./fonts/Ronzino-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/Ronzino-Oblique.woff2", weight: "400", style: "italic" },
    { path: "./fonts/Ronzino-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-per-note",
  preload: false,
  adjustFontFallback: false,
});

const ibarra = Ibarra_Real_Nova({
  variable: "--font-per-text",
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  preload: false,
});

const newsreader = Newsreader({
  variable: "--font-per-text-dark",
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  axes: ["opsz"],
  preload: false,
});

const gothic = League_Gothic({
  variable: "--font-per-poster",
  subsets: ["latin", "latin-ext"],
  preload: false,
});

export const fontVars = [mazius, numerals, ronzino, ibarra, newsreader, gothic].map((font) => font.variable).join(" ");
