"use client";

import { useState } from "react";
import { WEB_STYLES, type WebStyleId } from "@/skins/styles";
import { STYLE_PREVIEWS } from "./stylePreviews";

/** The web style choice on /settings: a row of pictures, and the one looked at
 * shown large. Nothing changes until "Use …" is pressed; that saves the choice
 * and loads the page again, since the style decides what the server draws. */
export default function WebStylePicker({ current }: { current: WebStyleId }) {
  const [shown, setShown] = useState<WebStyleId>(current);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const style = WEB_STYLES.find((s) => s.id === shown) ?? WEB_STYLES[0];
  const { laptop, phone } = STYLE_PREVIEWS[style.id];

  async function use() {
    setSaving(true);
    setFailed(false);
    try {
      const res = await fetch("/api/web-style", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ style: style.id }),
      });
      if (!res.ok) throw new Error(String(res.status));
      window.location.reload();
    } catch {
      setSaving(false);
      setFailed(true);
    }
  }

  return (
    <div data-ui="style-picker" className="mt-6">
      <fieldset disabled={saving} className="min-w-0">
        <legend className="sr-only">Look at a web style</legend>
        <div className="-mx-1 flex gap-4 overflow-x-auto px-1 py-1 sm:grid sm:grid-cols-5 sm:overflow-visible">
          {WEB_STYLES.map((s) => (
            <label key={s.id} className="group relative w-36 shrink-0 cursor-pointer sm:w-auto">
              <input
                type="radio"
                name="web-style"
                value={s.id}
                checked={s.id === shown}
                onChange={() => {
                  setShown(s.id);
                  setFailed(false);
                }}
                className="peer sr-only"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={STYLE_PREVIEWS[s.id].laptop.src}
                width={STYLE_PREVIEWS[s.id].laptop.width}
                height={STYLE_PREVIEWS[s.id].laptop.height}
                alt=""
                className="block h-auto w-full opacity-75 outline-1 outline-line transition-opacity group-hover:opacity-100 peer-checked:opacity-100 peer-checked:outline-3 peer-checked:outline-ink peer-focus-visible:outline-3 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-ink"
              />
              <span className="mt-2 block text-sm font-bold leading-tight">{s.name}</span>
              {s.id === current && <span className="block text-xs text-ink-muted">In use</span>}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-7 grid items-start gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1fr)_17rem]">
        {/* The phone lies over the laptop's corner and hangs a little below it. */}
        <div className="relative order-last pb-[5%] pr-[5%] lg:order-first">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={laptop.src}
            width={laptop.width}
            height={laptop.height}
            alt={`${style.name} on a laptop`}
            className="block h-auto w-full shadow-[0_18px_50px_-18px_rgba(0,0,0,0.55)] ring-1 ring-black/15"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={phone.src}
            width={phone.width}
            height={phone.height}
            alt={`${style.name} on a phone`}
            className="absolute bottom-0 right-0 h-auto w-[21%] shadow-[0_14px_34px_-8px_rgba(0,0,0,0.7)] ring-1 ring-black/25"
          />
        </div>

        <div>
          <h3 data-ui="heading" className="font-display text-3xl font-semibold leading-tight">
            {style.name}
          </h3>
          <p className="mt-2 text-[15px] leading-relaxed">{style.line}</p>
          {style.unfinished && (
            <p data-ui="hint" className="mt-3 text-sm leading-relaxed text-ink-muted">
              Still being built. The picture shows where it is going; in the app, only parts of it look like this so far.
            </p>
          )}
          <div className="mt-4 flex min-h-10 items-center">
            {style.id === current ? (
              <p className="text-sm font-bold text-ink-muted">This is the style in use.</p>
            ) : (
              <button
                data-ui="button"
                data-variant="primary"
                type="button"
                onClick={use}
                disabled={saving}
                className="cursor-pointer rounded-full bg-ink px-5 py-2 text-sm font-bold text-bg transition-opacity hover:opacity-85 disabled:opacity-60"
              >
                {saving ? "Changing the style…" : `Use ${style.name}`}
              </button>
            )}
          </div>
          {failed && (
            <p role="alert" className="mt-2 text-sm">
              The choice was not saved. Try again.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
