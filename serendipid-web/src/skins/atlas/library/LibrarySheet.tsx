"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import CreativeStatusBar from "@/components/CreativeStatusBar";
import type { LibraryQuery } from "@/lib/creative";
import { creativeHref, lookName, parseLooks, parseRole } from "@/lib/creativeLabels";
import { MAX_CHOSEN, useWish } from "@/lib/useWish";
import type { CreativeRole, CreativeStatus } from "@/types/domain";
import { useBodyClass, usePhone, useSheet } from "../lib/sheet";
import Ledger from "../parts/Ledger";
import { Toggle, Words } from "./Filters";
import { craftWord, fits, groupOf, isFiltering, libraryHref, roleWord, type Filter, type Found, type Ref } from "./refs";
import { COLS, Sheet, START_ZOOM, type SheetView } from "./sheet";
import { Tray } from "./Tray";

const ROLES: CreativeRole[] = ["work", "tutorial", "tool_or_resource", "process", "theory", "other"];
const VIEWS: SheetView[] = ["pictures", "colour", "index"];
/** Crafts in the line before "more crafts". */
const CRAFTS_SHOWN = 8;

/** What the address filters by. */
function useQuery(): [LibraryQuery, (next: LibraryQuery) => void] {
  const params = useSearchParams();
  const query = useMemo<LibraryQuery>(
    () => ({
      q: params.get("q")?.trim() || undefined,
      craft: params.get("craft") || undefined,
      role: parseRole(params.get("role")),
      looks: parseLooks(params.getAll("look")),
      reference: params.get("reference") === "1",
    }),
    [params]
  );
  // The page holds the whole Library, so a filter only changes the address.
  return [
    query,
    (next) => {
      if (libraryHref(next) !== libraryHref(query)) window.history.pushState(null, "", libraryHref(next));
    },
  ];
}

/** The owner's references: what the server knows, and the marks put since. */
function useMine() {
  const router = useRouter();
  const [marks, setMarks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const isMine = (ref: Ref) => marks.get(ref.id) ?? ref.reference;
  const put = (id: string, on: boolean) => setMarks((before) => new Map(before).set(id, on));

  // The same route as ReferenceButton.
  async function toggle(ref: Ref) {
    if (busy) return;
    const next = !isMine(ref);
    put(ref.id, next);
    setBusy(ref.id);
    setFailed(null);
    const res = await fetch(creativeHref(ref.id).replace("/creativity/", "/api/creative/posts/") + "/reference", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference: next }),
    }).catch(() => null);
    setBusy(null);
    if (res?.ok) return router.refresh();
    put(ref.id, !next);
    setFailed(ref.id);
  }
  return { marks, isMine, toggle, busy, failed };
}

export default function LibrarySheet({ refs, status, queue, found: answer }: { refs: Ref[]; status: CreativeStatus; queue: string[]; found: Found | null }) {
  const router = useRouter();
  const phone = usePhone();
  const [query, setQuery] = useQuery();
  const { marks, isMine, toggle: toggleMine, busy, failed } = useMine();
  const { wish, has: isPicked, toggle: togglePick, full } = useWish();
  const [zoom, setZoom] = useState(START_ZOOM);
  const [view, setView] = useState<SheetView>("pictures");
  const [picking, setPicking] = useState(false);
  const [refused, setRefused] = useState(false);
  const [entry, setEntry] = useState<{ ref: Ref; slot: HTMLElement } | null>(null);

  // The find field lights prints while one types. Enter asks for a search of
  // the records, which is in the address; typing again leaves that search.
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  const [left, setLeft] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  if (left !== null && !query.q) setLeft(null);
  const asked = query.q !== left ? query.q : undefined;
  const found = asked && answer?.q === asked ? answer : null;
  const text = asked ?? typed;
  useEffect(() => {
    const timer = setTimeout(() => setWords(typed.trim().toLowerCase()), 120);
    return () => clearTimeout(timer);
  }, [typed]);

  const sheet = useSheet();
  const away = sheet.away && view !== "index";
  const cols = COLS[phone ? "phone" : "wide"];

  useBodyClass("atl-page-library");
  useBodyClass("atl-view-index", view === "index");

  // ---- what is lit ----------------------------------------------------------------
  const { craft, role, looks = [], reference } = query;
  const byId = useMemo(() => new Map(refs.map((ref) => [ref.id, ref])), [refs]);
  // A mark taken off while only references are lit stays lit, so that a slip can be undone.
  const [slips, setSlips] = useState<ReadonlySet<string>>(new Set());
  if (!reference && slips.size) setSlips(new Set());
  const { lit, counts } = useMemo(() => {
    const filter: Filter = { craft: query.craft, role: query.role, looks: query.looks, reference: query.reference, words: found ? "" : (asked?.toLowerCase() ?? words), found };
    const mine = (ref: Ref) => slips.has(ref.id) || (marks.get(ref.id) ?? ref.reference);
    const forRole = refs.filter((ref) => fits(ref, filter, mine, "role"));
    const forCraft = refs.filter((ref) => fits(ref, filter, mine, "craft"));
    return {
      lit: isFiltering(filter) ? new Set(refs.filter((ref) => fits(ref, filter, mine)).map((ref) => ref.id)) : null,
      counts: {
        roles: [{ value: "", label: "everything", n: forRole.length }, ...ROLES.map((value) => ({ value, label: roleWord(value), n: forRole.filter((ref) => ref.role === value).length }))],
        crafts: (all: string[]) => [{ value: "", label: "every craft", n: forCraft.length }, ...all.map((value) => ({ value, label: craftWord(value), n: forCraft.filter((ref) => ref.crafts.includes(value)).length }))],
        mine: refs.filter((ref) => fits(ref, filter, mine, "reference") && (marks.get(ref.id) ?? ref.reference)).length,
      },
    };
  }, [refs, query, asked, words, found, marks, slips]);
  // In the order of the whole Library, so that a filter does not move the words.
  const crafts = useMemo(() => {
    const n = new Map<string, number>();
    for (const ref of refs) for (const name of ref.crafts) n.set(name, (n.get(name) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [refs]);

  // ---- the sheet, which lays itself out ----------------------------------------------
  const sheetBox = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const board = useRef<Sheet | null>(null);
  function pick(id: string) {
    setRefused(full && !isPicked(id));
    togglePick(id);
  }
  function mark(ref: Ref) {
    if (reference && isMine(ref)) setSlips((before) => new Set(before).add(ref.id));
    toggleMine(ref);
  }
  const now = useRef({ away, picking, pick, mark });
  useLayoutEffect(() => {
    now.current = { away, picking, pick, mark };
  });

  useLayoutEffect(() => {
    const made = new Sheet({
      sheet: sheetBox.current!,
      rows: rows.current!,
      isAway: () => now.current.away,
      isPicking: () => now.current.picking,
      go: (href) => router.push(href),
      onPick: (id) => now.current.pick(id),
      onMine: (ref) => now.current.mark(ref),
      onEntry: (ref, slot) => setEntry(ref && slot ? { ref, slot } : null),
    });
    board.current = made;
    return () => made.destroy();
  }, [router]);
  useLayoutEffect(() => board.current?.show(refs), [refs, router]);
  useLayoutEffect(() => board.current?.light(lit, found), [lit, found, refs, router]);
  useLayoutEffect(() => board.current?.mark((ref) => marks.get(ref.id) ?? ref.reference, wish.posts.map((post) => post.shortcode)), [marks, wish, refs, router]);
  useLayoutEffect(() => board.current?.setZoom(zoom), [zoom, router]);
  useLayoutEffect(() => board.current?.setView(view), [view, router]);
  useLayoutEffect(() => board.current?.lay(), [away]);

  /** Asks the backend, which looks for the meaning and not only for the words. */
  function search() {
    const q = text.trim();
    if (q && q !== asked) startSearch(() => router.push(libraryHref({ ...query, q }), { scroll: false }));
  }

  function leaveSearch(next: string) {
    setLeft(asked ?? null);
    setTyped(next);
    setWords(next.trim().toLowerCase());
    setQuery({ ...query, q: undefined });
  }

  const chosen = entry && (byId.get(entry.ref.id) ?? entry.ref);
  const total = refs.length;
  const analysed = refs.filter((ref) => ref.role !== null).length;
  const mineInAll = refs.filter(isMine).length;
  const groups = new Set(refs.filter((ref) => ref.role !== null).map(groupOf)).size;
  const bits = [role && roleWord(role), craft && craftWord(craft), ...looks.map((look) => lookName(look)), reference && "my references"].filter(Boolean);
  const said = asked ?? words;

  return (
    <div className="atl-own">
      <div className={picking ? "atl-bench atl-bench-lib is-picking" : "atl-bench atl-bench-lib"}>
        <section className="atl-board" aria-label="The contact sheet">
          <div className="atl-lib-head">
            <header className="atl-strip">
              <div className="atl-plate-name">
                <h1 className="atl-plate-title">
                  <span className="atl-numeral">{analysed}</span>
                  {analysed === 1 ? "reference" : "references"}
                </h1>
                <p className="atl-plate-count" aria-live="polite">
                  {refused ? (
                    `${MAX_CHOSEN} is the most. Take one out to choose another.`
                  ) : lit ? (
                    <>
                      {lit.size} of {total} lit{(bits.length > 0 || said) && ": "}
                      {bits.join(", ")}
                      {said && `${bits.length ? ", " : ""}“${said}”`}.{" "}
                      {lit.size === 0 && reference && "Mark a post as a reference when you want to do something like it. "}
                      {lit.size === 0 && found && total > analysed && "Posts that were not analysed yet are not searched. "}
                      {asked ? (
                        <button type="button" onClick={() => leaveSearch("")}>
                          clear the search
                        </button>
                      ) : (
                        words && (
                          <button type="button" disabled={searching} onClick={search}>
                            {searching ? "searching" : "search inside the records"}
                          </button>
                        )
                      )}
                    </>
                  ) : analysed === 0 ? (
                    status.total === 0 ? "No creative posts yet. Sorting finds them among the posts you saved." : "Nothing was analysed yet."
                  ) : (
                    `In the order of their craft, ${groups} ${groups === 1 ? "craft" : "crafts"}. Under each print is a strip of the colours measured in it. ${mineInAll ? `${mineInAll} ${mineInAll === 1 ? "is" : "are"} marked as yours.` : ""}`
                  )}
                </p>
              </div>
              <div className="atl-strip-tools">
                <form
                  role="search"
                  className="atl-find"
                  onSubmit={(event) => {
                    event.preventDefault();
                    search();
                  }}
                >
                  <label htmlFor="atl-find">find</label>
                  <input
                    id="atl-find"
                    type="search"
                    maxLength={300}
                    placeholder="word, maker or look"
                    autoComplete="off"
                    spellCheck={false}
                    value={text}
                    onChange={(event) => (asked ? leaveSearch(event.target.value) : setTyped(event.target.value))}
                  />
                </form>
                <div className="atl-zoom" role="group" aria-label="Zoom">
                  <span className="atl-zoom-cap" aria-hidden>
                    zoom
                  </span>
                  <button type="button" aria-label="Zoom out, more prints in a row" onClick={() => setZoom(Math.max(0, zoom - 1))}>
                    &minus;
                  </button>
                  <label>
                    <span className="atl-sr">Prints in a row</span>
                    <input type="range" min={0} max={cols.length - 1} step={1} value={zoom} aria-valuetext={`${cols[zoom]} prints in a row`} onChange={(event) => setZoom(Number(event.target.value))} />
                  </label>
                  <button type="button" aria-label="Zoom in, fewer prints in a row" onClick={() => setZoom(Math.min(cols.length - 1, zoom + 1))}>
                    +
                  </button>
                </div>
                <div className="atl-views" role="group" aria-label="How to show the library">
                  {VIEWS.map((name) => (
                    <button key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            </header>
            {total > 0 && (
              <div className="atl-fline">
                <div className="atl-fline-row">
                  <Words name="What it is" words={counts.roles} set={role ?? ""} onSet={(value) => setQuery({ ...query, role: parseRole(value) })} />
                  <div className="atl-fwords atl-fwords-own">
                    <Toggle on={Boolean(reference)} count={String(counts.mine)} onClick={() => setQuery({ ...query, reference: !reference })}>
                      my references
                    </Toggle>
                    <Toggle on={picking} count={`${wish.posts.length} of ${MAX_CHOSEN}`} onClick={() => setPicking(!picking)}>
                      {picking ? "choosing for an idea" : "use for an idea"}
                    </Toggle>
                  </div>
                </div>
                <div className="atl-fline-row">
                  <Words name="Craft" words={counts.crafts(crafts)} set={craft ?? ""} onSet={(value) => setQuery({ ...query, craft: value || undefined })} limit={CRAFTS_SHOWN} unit="crafts" />
                </div>
                {looks.length > 0 && (
                  <div className="atl-fline-row">
                    <div className="atl-fwords">
                      {looks.map((look) => (
                        <Toggle key={look} on label={`Remove ${lookName(look)}`} onClick={() => setQuery({ ...query, looks: looks.filter((other) => other !== look) })}>
                          {lookName(look)}
                        </Toggle>
                      ))}
                      <Link href="/creativity/looks" className="atl-fword atl-fword-more">
                        all looks and techniques
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="atl-sheet-wrap">
            <div className="atl-lib-work">
              <CreativeStatusBar status={status} pending={queue} />
            </div>
            <div className="atl-csheet" ref={sheetBox} />
            {status.manual && (
              <p className="atl-lib-foot">
                Before the app could do this, part of the collection was analysed by hand.{" "}
                <Link href="/creativity/manual" className="atl-word-btn">
                  see those results
                </Link>
              </p>
            )}
          </div>
        </section>
        <Ledger label="The ledger: the same references as a list" say={lit ? `${lit.size} of ${total} lines` : `${total} lines`} away={away} onAway={sheet.set}>
          <div className="atl-rows" ref={rows} tabIndex={-1} />
        </Ledger>
      </div>
      <Tray
        open={picking}
        of={(id) => {
          const ref = byId.get(id);
          return ref && { title: ref.title, thumb: ref.thumb };
        }}
        onPoint={(id) => board.current?.point(id)}
      />
      {entry &&
        chosen &&
        createPortal(
          <>
            <Link className="atl-act" href={creativeHref(chosen.id)}>
              {chosen.role ? "open its record" : "open"}
            </Link>
            <button type="button" className="atl-act atl-act-line" aria-pressed={isMine(chosen)} disabled={busy === chosen.id} onClick={() => mark(chosen)}>
              {isMine(chosen) ? "my reference" : "mark as a reference"}
            </button>
            {chosen.role && (
              <button
                type="button"
                className="atl-act atl-act-line"
                aria-pressed={isPicked(chosen.id)}
                disabled={full && !isPicked(chosen.id)}
                title={full && !isPicked(chosen.id) ? `${MAX_CHOSEN} posts at most` : undefined}
                onClick={() => pick(chosen.id)}
              >
                {isPicked(chosen.id) ? "chosen for an idea" : "use for an idea"}
              </button>
            )}
            <button type="button" className="atl-act atl-act-line" onClick={() => board.current?.select(null)}>
              let go
            </button>
            {failed === chosen.id && <span className="atl-note-small">That was not saved. Try again.</span>}
          </>,
          entry.slot
        )}
    </div>
  );
}
