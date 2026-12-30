// Joins the font variables of every skin for the root layout. Each skin
// declares its own faces in <id>/fonts.ts; a browser only fetches the ones a
// page really uses.
import { fontVars as atlas } from "./atlas/fonts";
import { fontVars as catalogue } from "./catalogue/fonts";
import { fontVars as periodical } from "./periodical/fonts";
import { fontVars as screening } from "./screening/fonts";

export const skinFontVars = [catalogue, screening, periodical, atlas].filter(Boolean).join(" ");
