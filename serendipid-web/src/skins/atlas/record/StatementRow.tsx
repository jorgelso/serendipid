import Link from "next/link";
import { memo } from "react";
import { duration } from "../lib/words";
import { BASIS_WORDS, type Statement } from "./statements";

export const two = (n: number) => String(n).padStart(2, "0");
export const placeWord = (at: number, isVideo: boolean) => (isVideo ? duration(Math.max(0, at)) : `slide ${at}`);
/** The words of several things a class name is made of. */
export const words = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

interface StatementRowProps {
  s: Statement;
  isVideo: boolean;
  lang?: string;
  /** Its moments the playhead stands on. */
  now: string;
  pointed: boolean;
  selected: boolean;
  /** Lit by the legend. */
  match: boolean;
  wrong: boolean;
  failed: boolean;
}

/** One statement. What is pressed in it is handled by the ledger around it. */
export default memo(function StatementRow({ s, isVideo, lang, now, pointed, selected, match, wrong, failed }: StatementRowProps) {
  const near = now.split(" ");
  // Several frames can fall into the same second.
  const places = s.at.filter((at, i) => s.at.findIndex((other) => placeWord(other, isVideo) === placeWord(at, isVideo)) === i);
  return (
    <div className={words("atl-st", now && "is-now", pointed && "is-pointed", selected && "is-selected", match && "is-match", wrong && "is-wrong")} data-n={s.n}>
      <span className="atl-st-no">{two(s.n)}</span>
      <div className="atl-st-body">
        {s.word && <span className="atl-st-kind">{s.word}</span>}
        <p className="atl-st-text">
          {s.name && (
            <>
              <b>
                {s.href ? <Link href={s.href}>{s.name}</Link> : s.name}
                {!/[.!?]$/.test(s.name) && "."}
              </b>{" "}
            </>
          )}
          {s.says}
        </p>
        {!wrong && s.plain && (
          <p className="atl-st-plain">
            <span>the usual way: </span>
            {s.plain}
          </p>
        )}
        {!wrong && s.quote && (
          <p className="atl-st-quote atl-quote" lang={lang}>
            {s.quote}
          </p>
        )}
        {!wrong && (places.length > 0 || s.measure) && (
          <p className="atl-st-at">
            {places.map((at) => (
              <button key={at} type="button" className={words("atl-at", near.includes(String(at)) && "is-now")} data-at={at} aria-label={isVideo ? `Go to ${placeWord(at, true)} in the video` : `Go to slide ${at}`}>
                {placeWord(at, isVideo)}
              </button>
            ))}
            {s.measure && <span className="atl-st-measure">from {s.measure}</span>}
          </p>
        )}
        {!wrong && (s.links || (s.taught && s.taught.length > 0)) && (
          <div className="atl-st-more">
            {s.links?.map((link) => (
              <Link key={link.href} href={link.href} prefetch={false}>
                {link.text}
              </Link>
            ))}
            {s.taught && s.taught.length > 0 && (
              <>
                <span>taught in</span>
                {s.taught.map(({ id, title }) => (
                  <Link key={id} href={`/creativity/${encodeURIComponent(id)}`}>
                    {title}
                  </Link>
                ))}
              </>
            )}
          </div>
        )}
      </div>
      <div className="atl-st-side">
        <span className="atl-st-basis">
          <i className={`atl-bm atl-bm-${s.basis}`} aria-hidden />
          <span>{BASIS_WORDS[s.basis]}</span>
        </span>
        <button type="button" className="atl-st-wrong" data-wrong aria-pressed={wrong} aria-label={wrong ? "Marked as wrong. Take it back" : "Mark this as wrong"}>
          {wrong ? "wrong, undo" : "wrong?"}
        </button>
        {failed && (
          <span role="alert" className="atl-failed">
            That was not saved. Try again.
          </span>
        )}
      </div>
    </div>
  );
});
