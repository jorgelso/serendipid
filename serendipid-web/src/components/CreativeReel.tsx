"use client";

import Link from "next/link";
import { useState } from "react";
import { capitalized, clock, craftLabel, creativeHref, LOOK_LABELS, lookKey, looksHref, ROLE_LABELS, usd } from "@/lib/creativeLabels";
import type { PostNames } from "@/lib/postNames";
import { useCreativeAction, useRefreshWhile } from "@/lib/useCreativeAction";
import { useQualifyingView } from "@/lib/useQualifyingView";
import type {
  ClientPost,
  CreativeBasis,
  CreativeLookKind,
  CreativeMeasurements,
  CreativePlace,
  CreativePost,
  CreativeRecord,
  CreativeResearchList,
  CreativeStatementKind,
} from "@/types/domain";
import ChooseButton from "./ChooseButton";
import CreativeStatement from "./CreativeStatement";
import { PostRef } from "./ManualLinks";
import MediaViewer, { type MediaJump } from "./MediaViewer";
import ReferenceButton from "./ReferenceButton";
import ResearchPanel from "./ResearchPanel";

const BUTTON =
  "cursor-pointer rounded-full border border-line px-4 py-1.5 text-sm font-bold transition-colors hover:bg-surface-2 disabled:cursor-default disabled:opacity-50";

const SLOT_LABELS: Record<string, string> = {
  why: "A reason to make something",
  form: "A form",
  matter: "A material or subject",
  sound: "A sound",
  how: "A way of working",
};

function howToTitle(role: CreativeRecord["role"]): string {
  if (role === "tutorial" || role === "tool_or_resource") return "Do it as shown";
  return role === "theory" ? "How to use it" : "How to get this look";
}

const anchor = (title: string) => title.toLowerCase().replaceAll(" ", "-");

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    // The scroll margin is the navigation bar, and on phones also the media that stays in view.
    <section data-ui="section" id={anchor(title)} className="mt-10 scroll-mt-[52vh] lg:scroll-mt-24">
      <h2 data-ui="heading" className="font-display text-xl font-semibold">{title}</h2>
      {note && <p className="mt-1 max-w-prose text-sm text-ink-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const WORK_TITLE = "What makes it work";
const FEEL_TITLE = "Look and feel";
const MORE_TITLE = "Find out more";
const ROWS = "divide-y divide-line border-y border-line [&>li]:py-3 text-[15px] leading-relaxed";

function PlainList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div data-ui="section" className="mt-5">
      <h3 data-ui="heading" className="text-sm font-bold">{title}</h3>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink-muted">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function Measured({ measured }: { measured: CreativeMeasurements }) {
  const look = measured.look ?? measured.look_all;
  const { shots, camera } = measured;
  const moves = Object.entries(camera?.seconds_by_label ?? {});
  const facts: [string, string][] = [];
  if (measured.duration_s) facts.push(["Length", clock(measured.duration_s)]);
  if (measured.count) facts.push(["Pictures", String(measured.count)]);
  if (shots) {
    facts.push(["Shots", String(shots.count)]);
    if (shots.count > 1) facts.push(["Typical shot", `${shots.median_s.toFixed(1)} s (${shots.shortest_s.toFixed(1)} to ${shots.longest_s.toFixed(1)})`]);
  }
  // Half of the shots or more gave no reliable tracking: say nothing.
  if (camera && moves.length && camera.shots_weak * 2 < camera.shots_measured) {
    facts.push(["Camera", moves.slice(0, 3).map(([label, seconds]) => `${label} ${Math.round(seconds)} s`).join(", ")]);
  }
  if (look) {
    facts.push(["Brightness", `${Math.round(look.lightness_mean)} of 100`]);
    facts.push(["Color strength", look.near_monochrome ? "almost none" : `${Math.round(look.saturation_mean)} of 100`]);
  }
  return (
    <Section title="Measured" note="Counted by code, not judged. Fast camera moves can be counted as cuts.">
      {look && (
        <div className="mb-4 flex h-12 overflow-hidden rounded-xl" role="img" aria-label={`Main colors: ${look.palette.map((c) => c.hex).join(", ")}`}>
          {look.palette.map((color) => (
            <div key={color.hex} title={`${color.hex}, ${Math.round(color.share * 100)}%`} style={{ background: color.hex, flexGrow: color.share }} />
          ))}
        </div>
      )}
      <dl data-ui="grid" className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div data-ui="stat" key={label}>
            <dt className="text-ink-muted">{label}</dt>
            <dd className="font-bold">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

const SMALL_LINK = "mt-1 inline-block text-xs font-bold text-coral-ink";

/** Under a technique: the posts that share it and the ones that teach it. A technique without a shared name offers a search. */
function TechniqueLinks({ name, shared, names }: { name: string; shared?: NonNullable<CreativePost["techniques"]>[number]; names: PostNames }) {
  if (!shared) {
    return (
      <Link data-ui="button" data-variant="quiet" href={`/creativity?q=${encodeURIComponent(name)}`} className={SMALL_LINK}>
        Find more like this
      </Link>
    );
  }
  const teachers = shared.teachers.filter((shortcode) => names.has(shortcode));
  return (
    <>
      {shared.posts > 1 && (
        <Link data-ui="button" data-variant="quiet" href={looksHref(lookKey("techniques", shared.name))} className={SMALL_LINK}>
          {capitalized(shared.name)}: all {shared.posts} posts
        </Link>
      )}
      {teachers.length > 0 && (
        <div className="mt-2">
          <p className="text-xs text-ink-muted">Saved posts that teach it</p>
          <ul className="mt-1.5 grid gap-2 sm:grid-cols-2">
            {teachers.map((shortcode) => (
              <li key={shortcode}>
                <PostRef shortcode={shortcode} names={names} href={creativeHref(shortcode)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Statements({
  post,
  record,
  names,
  research,
  onJump,
}: {
  post: CreativePost;
  record: CreativeRecord;
  names: PostNames;
  research: CreativeResearchList | null;
  onJump: (jump: MediaJump) => void;
}) {
  const wrong = new Set(post.wrong.map((w) => `${w.kind}|${w.text}`));
  const statement = (
    kind: CreativeStatementKind,
    text: string,
    entry: { basis: CreativeBasis; where: CreativePlace },
    shown: React.ReactNode = text
  ) => (
    <CreativeStatement
      shortcode={post.shortcode}
      kind={kind}
      text={text}
      basis={entry.basis}
      place={entry.where}
      initiallyWrong={wrong.has(`${kind}|${text}`)}
      onJump={onJump}
    >
      {shown}
    </CreativeStatement>
  );

  const { steps, needs, unknown } = record.how_to_make;
  const howTo = steps.length > 0 && (
    <Section
      key="how"
      title={howToTitle(record.role)}
      note="Worked out from the post. Only steps marked Said or On screen come from the maker."
    >
      <ol className={ROWS}>
        {steps.map((step, i) => (
          <li data-ui="row" key={step.step} className="flex gap-3">
            <span className="w-5 shrink-0 font-display font-semibold text-ink-muted">{i + 1}</span>
            <div className="min-w-0 flex-1">{statement("step", step.step, step)}</div>
          </li>
        ))}
      </ol>
      {needs.length > 0 && (
        <div data-ui="section" className="mt-5">
          <h3 data-ui="heading" className="text-sm font-bold">What you need</h3>
          <ul className={`mt-1.5 ${ROWS}`}>
            {needs.map((need) => (
              <li data-ui="row" key={need.item}>{statement("need", need.item, need)}</li>
            ))}
          </ul>
        </div>
      )}
      <PlainList title="Not known" items={unknown} />
    </Section>
  );
  const claims = (
    <Section key="claims" title={WORK_TITLE}>
      <ul className={ROWS}>
        {record.claims.map((claim) => (
          <li data-ui="row" key={claim.claim}>
            {statement(
              "claim",
              claim.claim,
              claim,
              <>
                <span className="font-bold">{capitalized(claim.aspect)}.</span> {claim.claim}
              </>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
  // A tutorial or tool is saved for what it teaches, a work for what it is.
  const instructive = record.role === "tutorial" || record.role === "tool_or_resource";

  const looks = (Object.keys(LOOK_LABELS) as CreativeLookKind[]).flatMap((kind) =>
    (record.look_and_feel?.[kind] ?? []).map((entry) => ({ kind, entry }))
  );

  // Right after what the post itself says about how it was made.
  const more = research && (
    <Section
      key="more"
      title={MORE_TITLE}
      note="Looks on the web for how this was made and how to do it yourself. Every source is read again by a second model before it is shown."
    >
      <ResearchPanel target={{ shortcode: post.shortcode }} list={research} />
    </Section>
  );

  const how = [...(howTo ? [howToTitle(record.role)] : []), ...(more ? [MORE_TITLE] : [])];
  const titles = [
    ...(instructive ? [...how, WORK_TITLE] : [WORK_TITLE, ...how]),
    ...(looks.length ? [FEEL_TITLE] : []),
    ...(record.techniques.length ? ["Techniques"] : []),
    ...(record.offers.length ? ["What you could borrow"] : []),
    ...(record.items.length ? ["Named in the post"] : []),
    ...(post.measured ? ["Measured"] : []),
  ];

  return (
    <>
      <nav data-ui="page-index" aria-label="On this page" className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm font-bold">
        {titles.map((title) => (
          <a key={title} href={`#${anchor(title)}`} className="text-coral-ink hover:underline">
            {title}
          </a>
        ))}
      </nav>
      {instructive ? [howTo, more, claims] : [claims, howTo, more]}

      {looks.length > 0 && (
        <Section title={FEEL_TITLE} note="A reading of the pictures and words; the sound is not heard. A name leads to the other posts that share it.">
          <ul className={ROWS}>
            {looks.map(({ kind, entry }) => (
              <li data-ui="row" key={`${kind}${entry.name}`}>
                {statement(
                  kind.slice(0, -1) as CreativeStatementKind,
                  `${entry.name}: ${entry.shown_by}`,
                  entry,
                  <>
                    <span className="text-ink-muted">{LOOK_LABELS[kind]}</span>{" "}
                    <Link href={looksHref(lookKey(kind, entry.name))} className="font-bold text-coral-ink">
                      {capitalized(entry.name)}.
                    </Link>{" "}
                    {entry.shown_by}
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {record.techniques.length > 0 && (
        <Section title="Techniques">
          <ul className={ROWS}>
            {record.techniques.map((technique) => (
              <li data-ui="row" key={technique.name}>
                {statement(
                  "technique",
                  `${technique.name}: ${technique.evidence}`,
                  technique,
                  <>
                    <span className="font-bold">{technique.name}.</span> {technique.evidence}
                  </>
                )}
                <TechniqueLinks
                  name={technique.name}
                  shared={post.techniques?.find((t) => t.text === `${technique.name}: ${technique.evidence}`)}
                  names={names}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {record.offers.length > 0 && (
        <Section title="What you could borrow">
          <ul className={ROWS}>
            {record.offers.map((offer) => (
              <li data-ui="row" key={offer.gives}>
                {statement(
                  "offer",
                  offer.gives,
                  offer,
                  <>
                    <span className="font-bold">{SLOT_LABELS[offer.slot] ?? offer.slot}.</span> {offer.gives}
                    {offer.plain_default && (
                      <span className="block text-sm text-ink-muted">Instead of the usual: {offer.plain_default}</span>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {record.items.length > 0 && (
        <Section title="Named in the post">
          <ul className={ROWS}>
            {record.items.map((item) => (
              <li data-ui="row" key={`${item.name}${item.what}`}>
                {statement(
                  "item",
                  `${item.name}: ${item.what}`,
                  item,
                  <>
                    <span className="font-bold">{item.name}.</span> {item.what}
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {post.measured && <Measured measured={post.measured} />}
      <PlainList title="What could not be judged" items={record.not_assessable} />
    </>
  );
}

/** The page of one post in the Library: the media stays in view while its
 * statements are read, and a time or slide number moves the media there. */
export default function CreativeReel({
  post,
  creative,
  initialJump,
  lookUsd,
  names,
  research,
  renderMedia,
}: {
  post: ClientPost;
  creative: CreativePost;
  initialJump?: MediaJump;
  lookUsd: number;
  // The posts that teach its techniques.
  names: PostNames;
  // Null when the backend cannot search the web yet.
  research: CreativeResearchList | null;
  // A web style's own player in place of MediaViewer (src/skins).
  renderMedia?: (media: { jump?: MediaJump; onVideoTimeUpdate: (currentTime: number, duration: number) => void }) => React.ReactNode;
}) {
  const { onVideoTimeUpdate } = useQualifyingView(post);
  const { run, busy, error } = useCreativeAction();
  const [jump, setJump] = useState(initialJump);
  const { record, job } = creative;
  const running = job !== null && job !== "failed";
  useRefreshWhile(running);

  const path = `/api/creative/posts/${encodeURIComponent(post.shortcode)}`;
  const analyse = (again: boolean) => run("/api/creative/analyse", { shortcodes: [post.shortcode], again });
  const setScope = (inScope: boolean) => run(`${path}/scope`, { inScope });

  return (
    <div className="lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-10">
      <div className="sticky top-16 z-10 -mx-5 bg-bg px-5 pb-3 lg:top-20 lg:mx-0 lg:self-start lg:px-0">
        {renderMedia ? (
          renderMedia({ jump, onVideoTimeUpdate })
        ) : (
          <MediaViewer
            post={post}
            onVideoTimeUpdate={onVideoTimeUpdate}
            jump={jump}
            heightClass="max-h-[38vh] lg:max-h-[70vh]"
          />
        )}
      </div>

      <div className="mt-4 lg:mt-0">
        <header className="mb-8">
          <p data-ui="page-title" className="font-display text-2xl font-semibold leading-snug">{record?.one_line ?? (post.title || "Untitled reel")}</p>
          <p data-ui="post-meta" className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-muted">
            <a href={post.url} target="_blank" rel="noreferrer" className="font-bold hover:text-coral-ink">
              @{post.username}
            </a>
            {record && <span>{[ROLE_LABELS[record.role], ...record.disciplines.map(craftLabel)].join(", ")}</span>}
            <Link href={`/post/${encodeURIComponent(post.shortcode)}`} className="font-bold text-coral-ink">
              Summary and notes
            </Link>
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <ReferenceButton shortcode={post.shortcode} initial={creative.reference} />
            {record && creative.in_scope && <ChooseButton shortcode={post.shortcode} />}
          </div>
        </header>

        {creative.in_scope !== true && (
          <div data-ui="notice" data-tone="info" className="mb-8 flex flex-wrap items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3 text-sm">
            <span>This post is not in the Library.</span>
            <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} disabled={busy} onClick={() => setScope(true)}>
              Add it
            </button>
          </div>
        )}

        {running && (
          <p data-ui="notice" data-tone="info" className="mb-8 rounded-2xl bg-surface-2 px-4 py-3 text-sm">
            {job === "waiting" ? "Waiting to be analysed." : "Being analysed. This takes a few minutes; you can leave the page."}
          </p>
        )}
        {job === "failed" && <p data-ui="notice" data-tone="danger" className="mb-4 text-sm text-danger">Could not be analysed: {creative.error}</p>}
        {creative.in_scope && !record && !running && (
          <div data-ui="notice" data-tone="empty" className="mb-8 space-y-3 text-sm">
            <p className="max-w-prose text-ink-muted">
              Not analysed yet. Its frames, caption and transcript are sent to Anthropic.
            </p>
            <button data-ui="button" data-variant="primary"
              type="button"
              disabled={busy}
              onClick={() => analyse(false)}
              className="cursor-pointer rounded-full bg-ink px-4 py-1.5 font-bold text-bg disabled:opacity-50"
            >
              Analyse this post for about {usd(lookUsd)}
            </button>
          </div>
        )}
        {error && <p data-ui="notice" data-tone="danger" className="mb-4 text-sm text-danger">{error}</p>}

        {record && <Statements key={creative.created_at} post={creative} record={record} names={names} research={research} onJump={setJump} />}

        {(record || creative.in_scope) && (
          <footer className="mt-12 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm text-ink-muted">
            {record && (
              <span className="mr-auto">
                Analysed on {new Date(creative.created_at!).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" })} by{" "}
                {creative.model}
              </span>
            )}
            {record && !running && creative.in_scope && (
              <button data-ui="button" data-variant="secondary" type="button" className={BUTTON} disabled={busy} onClick={() => analyse(true)}>
                Analyse again for about {usd(lookUsd)}
              </button>
            )}
            {creative.in_scope && (
              <button data-ui="button" data-variant="danger" type="button" className={BUTTON} disabled={busy} onClick={() => setScope(false)}>
                Doesn’t belong in the Library
              </button>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
