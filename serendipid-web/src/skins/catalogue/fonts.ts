// The faces of the Catalogue web style. The picker on /settings draws its
// specimen with --font-cat-display and --font-cat-text.
//
//   Cooper*           titles, and anything longer than three lines
//   Compagnon         the typewriter: every entry, number, date and control.
//                     Its bold is a script, so it is a family of its own
//                     (--font-cat-script), used only to name a section; a
//                     `font-bold` anywhere in the app gets the medium.
//   Stardos Stencil   one stamped word
//   Mynerve           the owner's hand: what they wrote, chose or marked
//
// Cooper* and Compagnon are not on Google Fonts; their files are in ./fonts
// (SIL Open Font License, see fonts/OFL.txt). None is preloaded: the root
// layout joins every skin's faces, and a preload would reach the other styles.
import localFont from "next/font/local";
import { Mynerve, Stardos_Stencil } from "next/font/google";

const cooper = localFont({
  src: [
    { path: "./fonts/Cooper.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/CooperI.woff2", weight: "100 900", style: "italic" },
  ],
  variable: "--font-cat-display",
  fallback: ["Iowan Old Style", "Georgia", "serif"],
  preload: false,
  adjustFontFallback: false,
});

const compagnon = localFont({
  src: [
    { path: "./fonts/Compagnon-Light.woff2", weight: "300", style: "normal" },
    { path: "./fonts/Compagnon-Roman.woff2", weight: "400", style: "normal" },
    { path: "./fonts/Compagnon-Italic.woff2", weight: "400", style: "italic" },
    { path: "./fonts/Compagnon-Medium.woff2", weight: "500 900", style: "normal" },
  ],
  variable: "--font-cat-text",
  fallback: ["Courier New", "monospace"],
  preload: false,
  adjustFontFallback: false,
});

const script = localFont({
  src: [{ path: "./fonts/Compagnon-Bold.woff2", weight: "400 700", style: "normal" }],
  variable: "--font-cat-script",
  fallback: ["Courier New", "monospace"],
  preload: false,
  adjustFontFallback: false,
});

const stencil = Stardos_Stencil({
  variable: "--font-cat-stamp",
  subsets: ["latin"],
  weight: ["400", "700"],
  preload: false,
});

const hand = Mynerve({
  variable: "--font-cat-hand",
  subsets: ["latin"],
  weight: "400",
  preload: false,
});

export const fontVars = [cooper, compagnon, script, stencil, hand].map((font) => font.variable).join(" ");
