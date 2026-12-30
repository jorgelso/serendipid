"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RECOMMENDATION_STRATEGIES, useRecommendations } from "@/components/RecommendationsRail";
import { useBodyClass, useSheet, useStored } from "../lib/sheet";
import { monthName, UNDATED, type AtlasPost, type Pick } from "../lib/words";
import Boards from "../parts/Boards";
import Importance from "../parts/Importance";
import Ledger from "../parts/Ledger";
import Remove from "../parts/Remove";
import type { Month } from "../server/archive";
import TopLine from "../TopLine";
import { Board, type Count, type Look, type Picks } from "./board";
import Ruler from "./Ruler";

const LOOKS: { value: Look; label: string }[] = [
  { value: "category", label: "by category" },
  { value: "day", label: "by day" },
  { value: "index", label: "index" },
];

/** The recommendations, with the saves their reasons name found in the archive. */
function usePicks() {
  const { strategy, setStrategy, posts, reasons, coldStart, error, loading } = useRecommendations();
  const [found, setFound] = useState<{ of: typeof posts; list: Pick[] } | null>(null);
  useEffect(() => {
    if (loading || posts.length === 0) return;
    let stale = false;
    fetch("/api/atlas/picks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reasons: posts.map((post) => [post.shortcode, coldStart ? "among your most important recent saves" : (reasons[post.shortcode] ?? "")]) }),
    })
      .then((res) => (res.ok ? res.json() : { picks: [] }))
      .then((data: { picks: Pick[] }) => !stale && setFound({ of: posts, list: data.picks }))
      .catch(() => !stale && setFound({ of: posts, list: [] }));
    return () => {
      stale = true;
    };
  }, [posts, reasons, coldStart, loading]);

  const picks: Picks =
    error || (!loading && posts.length === 0)
      ? { list: [], note: error ?? "Nothing to recommend yet." }
      : loading || found?.of !== posts
        ? { list: null }
        : { list: found.list, note: coldStart ? "Not enough activity yet. These are your most important recent saves: search, open and rate a few to get real recommendations." : undefined };
  // The board draws again when these change and not on every render.
  const key = picks.list === null ? "loading" : `${picks.note ?? ""} ${picks.list.map((pick) => pick.post.id).join(" ")}`;
  return { strategy, setStrategy, picks, key };
}

export default function HomePlate({ months, from, newest }: { months: Month[]; from: number; newest: AtlasPost[] }) {
  const router = useRouter();
  const last = months.at(-1)?.key ?? UNDATED;
  const asked = useSearchParams().get("m");
  const month = asked && months.some((entry) => entry.key === asked) ? asked : last;
  const [loaded, setLoaded] = useState<Record<string, AtlasPost[]>>({ [last]: newest });
  const [failed, setFailed] = useState<string | null>(null);
  const [look, setLook] = useStored<Look>("home-look", "category", ["category", "day", "index"]);
  const [query, setQuery] = useState("");
  const [lit, setLit] = useState<{ query: string; all: number; months: Record<string, number[]> } | null>(null);
  const [count, setCount] = useState<Count | null>(null);
  const [entry, setEntry] = useState<{ post: AtlasPost; slot: HTMLElement } | null>(null);
  const [scorer, setScorer] = useState<HTMLElement | null>(null);
  const { strategy, setStrategy, picks, key: picksKey } = usePicks();
  const sheet = useSheet();
  const away = sheet.away && look !== "index";
  const isAway = useRef(away);
  const plate = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const board = useRef<Board | null>(null);

  useBodyClass("atl-page-home");
  useBodyClass("atl-view-index", look === "index");

  const fetchMonth = useCallback((key: string) => {
    fetch(`/api/atlas/plate?m=${key}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Couldn't load this month.");
        setLoaded((before) => ({ ...before, [key]: data.posts }));
        setFailed(null);
      })
      .catch((err) => setFailed(err instanceof Error ? err.message : "Couldn't load this month."));
  }, []);

  useLayoutEffect(() => {
    const made = new Board({
      plate: plate.current!,
      rows: rows.current!,
      isAway: () => isAway.current,
      open: (id) => router.push(`/post/${id}`),
      onCount: setCount,
      onEntry: (post, slot) => setEntry(post && slot ? { post, slot } : null),
      onScorer: setScorer,
    });
    board.current = made;
    return () => made.destroy();
  }, [router]);

  // The month, and with the newest one its recommendations.
  const posts = loaded[month];
  const shownPicks = useRef<Picks>(picks);
  useLayoutEffect(() => {
    shownPicks.current = picks;
  });
  useLayoutEffect(() => {
    if (posts) board.current?.show(posts, month === last ? shownPicks.current : null);
  }, [posts, month, last, picksKey, router]);
  useLayoutEffect(() => board.current?.setLook(look), [look, router]);
  useLayoutEffect(() => {
    isAway.current = away;
    board.current?.refill();
  }, [away]);

  // The month asked for, then the ones on either side, so that a step is immediate.
  useEffect(() => {
    if (!loaded[month]) return fetchMonth(month);
    const i = months.findIndex((entry) => entry.key === month);
    const next = [months[i - 1], months[i + 1]].find((entry) => entry && !loaded[entry.key]);
    if (next) fetchMonth(next.key);
  }, [month, months, loaded, fetchMonth]);

  // Find: the plate at once, the whole archive from the server.
  useEffect(() => {
    const wanted = query.trim().toLowerCase();
    const stop = new AbortController();
    const timer = setTimeout(() => {
      board.current?.find(wanted);
      if (!wanted) return setLit(null);
      fetch(`/api/atlas/find?q=${encodeURIComponent(wanted)}`, { signal: stop.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => data && setLit({ query: wanted, ...data }))
        .catch(() => {});
    }, 120);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [query]);

  useEffect(() => {
    document.title = `Serendipid: the plate for ${monthName(month)}`;
  }, [month]);

  function move(key: string) {
    if (key === month) return;
    window.history.replaceState(null, "", key === last ? "/" : `/?m=${key}`);
    window.scrollTo(0, 0);
  }

  const at = months.findIndex((entry) => entry.key === month);
  const dated = months.filter((entry) => entry.key !== UNDATED);
  const total = months[at]?.marks.length ?? 0;
  const step = (entry: Month | undefined, before: boolean) =>
    entry && (
      <button type="button" title={`${entry.marks.length} saved`} onClick={() => move(entry.key)}>
        {before && "before "}
        <b>{monthName(entry.key)}</b>
        {!before && " after"}
      </button>
    );
  const steps = (
    <>
      {step(months[at - 1], true)}
      {step(months[at + 1], false)}
    </>
  );
  const toLedger = (
    <button
      type="button"
      onClick={() => {
        if (look === "index") return rows.current?.focus();
        sheet.set(false);
        requestAnimationFrame(() => rows.current?.focus());
      }}
    >
      {look === "index" ? "the index below" : "the ledger"}
    </button>
  );

  return (
    <div className="atl-own">
      <TopLine trail={[["home"]]} steps={steps} />
      <div className={posts ? "atl-bench" : "atl-bench is-cut"}>
        <section className="atl-board" aria-label="The plate: this month's saves as pictures">
          <header className="atl-strip atl-strip-home">
            <div className="atl-plate-name">
              <p className="atl-plate-of">
                {month === UNDATED ? (
                  <>
                    the loose plate, outside the <b>{dated.length}</b> months
                  </>
                ) : (
                  <>
                    plate <b>{dated.findIndex((entry) => entry.key === month) + 1}</b> of {dated.length}
                  </>
                )}
              </p>
              <h1 className="atl-plate-title">{monthName(month)}</h1>
              <p className="atl-plate-count">
                {failed ? (
                  failed
                ) : count?.kind === "find" ? (
                  <>
                    <b>{look === "index" ? count.inMonth : count.lit}</b> {look === "index" ? "lines" : "lit on the plate"}, {count.inMonth} in this month
                    {lit && `, ${lit.all.toLocaleString("en")} in the whole archive (lit on the ruler below)`}.
                  </>
                ) : total === 0 ? (
                  "Nothing was saved in this month."
                ) : (
                  <>
                    <b>{total}</b> saved{month === UNDATED && ` before ${from} or with no date`}
                    {look === "day" && count && month !== UNDATED ? ` on ${count.days} ${count.days === 1 ? "day" : "days"}` : ""}.{" "}
                    {look === "category" && count && count.n === total && `${count.large} pinned large, ${count.n - count.large} more in the numbered strips; `}
                    {look === "category" ? "all" : "All"} {total} are in {toLedger}.
                  </>
                )}
              </p>
            </div>
            <div className="atl-strip-tools">
              <label className="atl-find">
                <span>find</span>
                <input type="search" placeholder="word, maker or tag" autoComplete="off" spellCheck={false} value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <div className="atl-views" role="group" aria-label="How the month is laid out">
                {LOOKS.map((entry) => (
                  <button key={entry.value} type="button" aria-pressed={look === entry.value} onClick={() => setLook(entry.value)}>
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="atl-home-steps">{steps}</div>
          </header>
          <div className="atl-plate" ref={plate} />
        </section>
        <Ledger label="The ledger: the same saves as a list" say={`${monthName(month)}, ${total} ${total === 1 ? "line" : "lines"}`} away={away} onAway={sheet.set}>
          <div className="atl-rows" ref={rows} tabIndex={-1} />
        </Ledger>
      </div>
      <Ruler months={months} current={month} lit={query.trim() ? (lit?.months ?? null) : null} onMove={move} />

      {scorer &&
        createPortal(
          <span className="atl-views" role="group" aria-label="How they are chosen">
            {RECOMMENDATION_STRATEGIES.map((option) => (
              <button key={option.value} type="button" aria-pressed={strategy === option.value} onClick={() => setStrategy(option.value)}>
                {option.label.toLowerCase()}
              </button>
            ))}
          </span>,
          scorer
        )}
      {entry &&
        createPortal(
          <Actions
            key={entry.post.id}
            post={entry.post}
            onLetGo={() => board.current?.select(null)}
            onChange={(change) => board.current?.update(entry.post.id, change)}
            onGone={() => {
              board.current?.update(entry.post.id, null);
              router.refresh();
            }}
          />,
          entry.slot
        )}
    </div>
  );
}

/** What can be done with the chosen save without opening it. */
function Actions({ post, onLetGo, onChange, onGone }: { post: AtlasPost; onLetGo: () => void; onChange: (change: Partial<AtlasPost>) => void; onGone: () => void }) {
  return (
    <>
      <p className="atl-entry-acts">
        <Link className="atl-act" href={`/post/${post.id}`}>
          open
        </Link>
        <button type="button" className="atl-act atl-act-line" onClick={onLetGo}>
          let go
        </button>
      </p>
      <p className="atl-entry-label">importance</p>
      <Importance shortcode={post.id} importance={post.importance} source={post.importanceSource} ai={post.importanceAi} onSaved={(saved) => onChange({ importance: saved.importance, importanceSource: saved.importance_source ?? null, importanceAi: saved.ai_importance ?? null })} />
      <Boards shortcode={post.id}>
        <a className="atl-word-btn" href={post.url} target="_blank" rel="noreferrer">
          see the original
        </a>
        <Remove shortcode={post.id} onGone={onGone} />
      </Boards>
    </>
  );
}
