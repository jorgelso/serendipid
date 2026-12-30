// The Catalogue web style. See ../README.md for what a skin provides.
//
// Shell.tsx      the room and the masthead (Chrome.tsx, lights.tsx)
// skin.css       all of its CSS, in partials
// fonts.ts       its faces
import type { SkinModule } from "../types";
import Shell from "./Shell";
import "./skin.css";

export const skin: SkinModule = {
  Shell,
  views: {},
};
