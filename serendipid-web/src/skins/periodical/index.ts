// The Periodical web style. See ../README.md for what a skin provides.
import type { SkinModule } from "../types";
import Home from "./views/Home";
import Library from "./views/Library";
import Post from "./views/Post";
import Project from "./views/Project";
import Record from "./views/Record";
import Shell from "./Shell";
import "./skin.css";

export const skin: SkinModule = {
  Shell,
  views: { Home, Post, Library, Record, Project },
};
