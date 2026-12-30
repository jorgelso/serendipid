// Server side of the web styles: which one this request asked for, and its
// skin module. Never import this from a "use client" file.
import { cache } from "react";
import { cookies } from "next/headers";
import { parseWebStyle, WEB_STYLE_COOKIE, type SkinId, type WebStyleId } from "./styles";
import { skin as atlas } from "./atlas";
import { skin as catalogue } from "./catalogue";
import { skin as periodical } from "./periodical";
import { skin as screening } from "./screening";
import type { SkinModule, SkinViews } from "./types";

/** The style of this request, from the cookie. Read once per request. */
export const getWebStyle = cache(async (): Promise<WebStyleId> => {
  return parseWebStyle((await cookies()).get(WEB_STYLE_COOKIE)?.value);
});

// Plain imports, not import(): the dev server did not pick up edits to a skin
// that was loaded with import(), and all skins' CSS is on every page anyway.
const SKINS: Record<SkinId, SkinModule> = { catalogue, screening, periodical, atlas };

/** The skin of a style, or null for `pulse`, which has none. */
export async function loadSkin(style?: WebStyleId): Promise<SkinModule | null> {
  const id = style ?? (await getWebStyle());
  if (id === "pulse") return null;
  return SKINS[id];
}

/** The chosen skin's own body for a page, if it has one. */
export async function skinView<Key extends keyof SkinViews>(key: Key): Promise<SkinViews[Key] | undefined> {
  return (await loadSkin())?.views?.[key];
}
