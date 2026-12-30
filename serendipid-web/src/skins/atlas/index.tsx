// The Atlas web style: a dark board of prints for looking, a pale ledger for
// reading. See ../README.md for what a skin provides.
import type { SkinModule } from "../types";
import Shell from "./Shell";
import Home from "./home/Home";
import Library from "./library/Library";
import SectionTray from "./library/Tray";
import Project from "./project/Project";
import Post from "./post/Post";
import Record from "./record/Record";
import "./skin.css";

export const skin: SkinModule = {
  Shell,
  views: { Home, Library, Project, WishBar: SectionTray, Post, Record },
};
