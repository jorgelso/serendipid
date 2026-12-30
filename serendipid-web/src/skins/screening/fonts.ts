// The faces of the Screening Room web style. The picker on /settings draws its
// specimen with --font-scr-display and --font-scr-text.
import localFont from "next/font/local";
import { Newsreader, Special_Gothic, Special_Gothic_Condensed_One } from "next/font/google";

// Libre Caslon Condensed is on Google Fonts but not in next/font's list, so its
// files are here (SIL Open Font License, fonts/OFL-LibreCaslonCondensed.txt).
// Two families, because next/font/local takes one unicode-range per family.
const caslon = localFont({
  src: [
    { path: "./fonts/LibreCaslonCondensed-Roman-latin.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/LibreCaslonCondensed-Italic-latin.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-scr-display",
  preload: false,
  adjustFontFallback: false,
});

const caslonExt = localFont({
  src: [
    { path: "./fonts/LibreCaslonCondensed-Roman-latin-ext.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/LibreCaslonCondensed-Italic-latin-ext.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-scr-display-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20AB, U+20AD-20C4",
    },
  ],
});

const newsreader = Newsreader({
  variable: "--font-scr-text",
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  axes: ["opsz"],
  preload: false,
});

const gothic = Special_Gothic({
  variable: "--font-scr-data",
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  preload: false,
});

const billing = Special_Gothic_Condensed_One({
  variable: "--font-scr-bill",
  subsets: ["latin", "latin-ext"],
  weight: "400",
  preload: false,
});

export const fontVars = [caslon, caslonExt, newsreader, gothic, billing].map((font) => font.variable).join(" ");
