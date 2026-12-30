import Link from "next/link";
import { SerendipidApiError } from "@/lib/apiClient";
import { loadLooks, type LookGroup, type LooksData } from "@/lib/creative";
import { capitalized, craftLabel, lookKey, lookName, looksHref } from "@/lib/creativeLabels";

// The analysed posts come from the backend on every request.
export const dynamic = "force-dynamic";

const SECTIONS = [
  { kind: "styles", title: "Styles", note: "What the pictures look like as a whole." },
  { kind: "moods", title: "Moods", note: "What the pictures and words set out to make you feel." },
  { kind: "themes", title: "Themes", note: "What the posts are about beyond their craft." },
] as const;

// Fewer posts than this is not something that comes back.
const RECURRING = 3;

const posts = (n: number) => `${n} post${n === 1 ? "" : "s"}`;

function LookTile({ group }: { group: LookGroup }) {
  const { key, count, thumbnails, crafts, helpers } = group;
  return (
    <Link data-ui="tile" href={looksHref(key)} className="group block overflow-hidden rounded-2xl border border-line bg-surface">
      <div data-ui="thumb" className="grid h-36 grid-cols-4 gap-px bg-surface-2">
        {thumbnails.map((src) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} src={src} alt="" loading="lazy" className="h-36 w-full object-cover" />
        ))}
      </div>
      <div className="px-3.5 py-3">
        <h3 data-ui="heading" className="font-bold leading-snug group-hover:text-coral-ink">{capitalized(lookName(key))}</h3>
        <p className="mt-0.5 text-xs text-ink-muted">
          {posts(count)}
          {helpers > 0 && `, ${helpers} of them ${helpers === 1 ? "a tutorial or tool" : "tutorials or tools"}`}
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">{crafts.map(craftLabel).join(", ")}</p>
      </div>
    </Link>
  );
}

export default async function LooksPage() {
  let data: LooksData;
  try {
    data = await loadLooks();
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading the looks."}
      </div>
    );
  }

  const { groups, together, techniques, analysed } = data;
  if (SECTIONS.every(({ kind }) => groups[kind].length === 0)) {
    return <p data-ui="notice" data-tone="empty" className="py-10 text-center text-sm text-ink-muted">Nothing here yet. Looks appear when posts in the Library are analysed.</p>;
  }
  return (
    <>
      <p data-ui="page-intro" className="max-w-prose text-sm text-ink-muted">
        What comes back across {posts(analysed)} you saved. The names are the model’s reading of each post, and you can mark one
        as wrong on the post’s page. They say what you saved, not what you like.
      </p>
      <nav data-ui="tabs" aria-label="On this page" className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm font-bold">
        {[
          ...SECTIONS.filter(({ kind }) => groups[kind].length > 0).map(({ kind, title }) => [kind, title]),
          ...(techniques.length > 0 ? [["techniques", "Techniques"]] : []),
        ].map(([id, title]) => (
          <a data-ui="tab" key={id} href={`#${id}`} className="text-coral-ink hover:underline">
            {title}
          </a>
        ))}
      </nav>
      {together.length > 0 && (
        <section data-ui="section" className="mt-8">
          <h2 data-ui="heading" className="font-display text-xl font-semibold">Often together</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {together.map(({ keys, count }) => (
              <li key={keys.join()}>
                <Link data-ui="chip" data-kind="tag"
                  href={looksHref(...keys)}
                  className="block rounded-full bg-surface-2 px-3.5 py-1.5 text-sm font-bold text-ink-muted hover:text-ink"
                >
                  {capitalized(lookName(keys[0]))} and {lookName(keys[1])}
                  <span className="ml-1.5 font-normal">{count}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {SECTIONS.map(({ kind, title, note }) => {
        const recurring = groups[kind].filter((group) => group.count >= RECURRING);
        const rare = groups[kind].filter((group) => group.count < RECURRING);
        if (!recurring.length && !rare.length) return null;
        return (
          <section data-ui="section" key={kind} id={kind} className="mt-10 scroll-mt-24">
            <h2 data-ui="heading" className="font-display text-xl font-semibold">{title}</h2>
            <p className="mt-1 mb-4 text-sm text-ink-muted">{note}</p>
            <div data-ui="grid" className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
              {recurring.map((group) => (
                <LookTile key={group.key} group={group} />
              ))}
            </div>
            {rare.length > 0 && (
              <p className="mt-4 text-sm leading-relaxed text-ink-muted">
                Once or twice:{" "}
                {rare.map((group, i) => (
                  <span key={group.key}>
                    {i > 0 && ", "}
                    <Link href={looksHref(group.key)} className="hover:text-coral-ink">
                      {lookName(group.key)}
                    </Link>
                  </span>
                ))}
              </p>
            )}
          </section>
        );
      })}
      {techniques.length > 0 && (
        <section data-ui="section" id="techniques" className="mt-10 scroll-mt-24">
          <h2 data-ui="heading" className="font-display text-xl font-semibold">Techniques</h2>
          <p className="mt-1 max-w-prose text-sm text-ink-muted">
            How the posts are made. The first number is the posts that use a technique; “teach it” counts the ones that show you how.
          </p>
          {techniques.map(({ group, techniques: names }) => (
            <div key={group} className="mt-5">
              <h3 data-ui="heading" className="text-sm font-bold">{group}</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {names.map(({ name, what, posts: count, taught }) => (
                  <li key={name}>
                    <Link data-ui="chip" data-kind="tag"
                      href={looksHref(lookKey("techniques", name))}
                      title={what}
                      className="block rounded-full bg-surface-2 px-3.5 py-1.5 text-sm font-bold text-ink-muted hover:text-ink"
                    >
                      {capitalized(name)}
                      <span className="ml-1.5 font-normal">
                        {count}
                        {taught > 0 && `, ${taught} teach${taught === 1 ? "es" : ""} it`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
