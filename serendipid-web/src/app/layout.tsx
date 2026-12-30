import type { Metadata } from "next";
import { Fredoka, Kalam, Nunito } from "next/font/google";
import "./globals.css";
import { skinFontVars } from "@/skins/fonts";
import PlainShell from "@/skins/PlainShell";
import { getWebStyle, loadSkin } from "@/skins/server";
import { WebStyleProvider } from "@/skins/WebStyleContext";

const fredoka = Fredoka({
  variable: "--font-fredoka",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const nunito = Nunito({
  variable: "--font-nunito",
  subsets: ["latin"],
});

// Handwritten/marker face, scoped to the study guides "corkboard" collage
// (src/app/study-guides) via the font-hand utility (globals.css) — not used
// anywhere else in the app, which keeps its normal Fredoka/Nunito voice.
const kalam = Kalam({
  variable: "--font-kalam",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "Serendipid — your saved reels, worth scrolling again",
  description: "Everything you've saved on Instagram, turned into a feed worth scrolling.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The web style chosen on /settings (src/skins). Its skin draws the
  // navigation; `pulse` has no skin and keeps the nav bar.
  const style = await getWebStyle();
  const Shell = (await loadSkin(style))?.Shell ?? PlainShell;
  return (
    <html
      lang="en"
      data-style={style}
      // A skin has one fixed look, so the dark block in globals.css is
      // switched off for it. `pulse` still follows the system.
      data-theme={style === "pulse" ? undefined : "light"}
      className={`${fredoka.variable} ${nunito.variable} ${kalam.variable} ${skinFontVars} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-bg text-ink">
        <WebStyleProvider style={style}>
          <Shell>{children}</Shell>
        </WebStyleProvider>
      </body>
    </html>
  );
}
