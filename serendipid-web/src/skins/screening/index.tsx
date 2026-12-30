// The Screening Room web style. See ../README.md for what a skin provides.
//
// Shell.tsx   the band at the top, the numbered foot, the sheet of all sections
// skin.css    tokens, then shell.css, base.css, pages.css, views.css
// views/      the five composed pages and their shared parts (Player, Title)
import type { SkinModule } from "../types";
import Shell from "./Shell";
import Home from "./views/Home";
import Library from "./views/Library";
import Post from "./views/Post";
import Project from "./views/Project";
import Record from "./views/Record";
import "./skin.css";

export const skin: SkinModule = {
  Shell,
  views: { Home, Post, Library, Record, Project },
};
