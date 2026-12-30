import type { Metadata } from "next";
import WebStylePicker from "@/components/settings/WebStylePicker";
import { getWebStyle } from "@/skins/server";

export const metadata: Metadata = { title: "Settings — Serendipid" };

export default async function SettingsPage() {
  const style = await getWebStyle();
  return (
    <div data-ui="page" className="mx-auto max-w-6xl px-5 py-8">
      <h1 data-ui="page-title" className="font-display text-3xl font-semibold">
        Settings
      </h1>
      <section data-ui="section" className="mt-8">
        <h2 data-ui="heading" className="font-display text-xl font-semibold">
          Web style
        </h2>
        <p data-ui="page-intro" className="mt-1 max-w-prose text-sm text-ink-muted">
          How the whole app looks. Every style shows the same posts and does the same things. The choice is kept in
          this browser, so a phone and a laptop can each have their own.
        </p>
        <WebStylePicker current={style} />
      </section>
    </div>
  );
}
