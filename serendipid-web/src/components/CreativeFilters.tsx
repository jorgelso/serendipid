import Form from "next/form";
import Link from "next/link";
import type { LibraryData, LibraryQuery } from "@/lib/creative";
import { capitalized, craftLabel, lookName, ROLE_LABELS } from "@/lib/creativeLabels";

function href(query: LibraryQuery): string {
  const params = new URLSearchParams();
  for (const key of ["q", "craft", "role"] as const) {
    if (query[key]) params.set(key, query[key]);
  }
  for (const look of query.looks ?? []) params.append("look", look);
  if (query.reference) params.set("reference", "1");
  const search = params.toString();
  return search ? `/creativity?${search}` : "/creativity";
}

function FilterRow({ label, options }: { label: string; options: { label: string; count?: number; href: string; active: boolean }[] }) {
  return (
    <nav data-ui="filters" aria-label={label} className="-mx-5 flex gap-1.5 overflow-x-auto px-5 sm:mx-0 sm:flex-wrap sm:px-0">
      {options.map((option) => (
        <Link data-ui="filter"
          key={option.label}
          href={option.href}
          scroll={false}
          aria-current={option.active ? "true" : undefined}
          className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors ${
            option.active ? "bg-ink text-bg" : "bg-surface-2 text-ink-muted hover:text-ink"
          }`}
        >
          {option.label}
          {option.count !== undefined && <span data-ui="chip" data-kind="count" className="ml-1.5 font-normal">{option.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Search box, type and craft of the Library. Everything is in the URL, so the back button works. */
export default function CreativeFilters({ query, data }: { query: LibraryQuery; data: LibraryData }) {
  const { q, craft, role, looks = [], reference } = query;
  return (
    <div className="mb-6 space-y-3">
      <Form action="/creativity" className="flex gap-2">
        <input data-ui="field"
          // Remounts when the search changes, so the box follows the back button.
          key={q ?? ""}
          type="search"
          name="q"
          defaultValue={q}
          maxLength={300}
          placeholder="Light through leaves, text on objects…"
          aria-label="Search the Library"
          className="min-w-0 flex-1 rounded-full border border-line bg-surface px-4 py-2 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-coral"
        />
        {craft && <input type="hidden" name="craft" value={craft} />}
        {role && <input type="hidden" name="role" value={role} />}
        {looks.map((look) => (
          <input key={look} type="hidden" name="look" value={look} />
        ))}
        {reference && <input type="hidden" name="reference" value="1" />}
        <button data-ui="button" data-variant="primary" type="submit" className="cursor-pointer rounded-full bg-ink px-5 py-2 text-sm font-bold text-bg">
          Search
        </button>
      </Form>
      <FilterRow
        label="References"
        options={[
          { label: "Whole Library", href: href({ ...query, reference: undefined }), active: !reference },
          { label: "My references", count: data.references, href: href({ ...query, reference: true }), active: Boolean(reference) },
        ]}
      />
      <FilterRow
        label="Type"
        options={[
          { label: "All types", href: href({ ...query, role: undefined }), active: !role },
          ...[...data.roles].map(([value, count]) => ({
            label: ROLE_LABELS[value],
            count,
            href: href({ ...query, role: value }),
            active: role === value,
          })),
        ]}
      />
      <FilterRow
        label="Craft"
        options={[
          { label: "All crafts", href: href({ ...query, craft: undefined }), active: !craft },
          ...[...data.crafts].map(([value, count]) => ({
            label: craftLabel(value),
            count,
            href: href({ ...query, craft: value }),
            active: craft === value,
          })),
        ]}
      />
      {looks.length > 0 && (
        <p data-ui="filters" className="flex flex-wrap items-center gap-2 text-sm">
          {looks.map((look) => (
            <Link data-ui="filter" data-active="true"
              key={look}
              href={href({ ...query, looks: looks.filter((other) => other !== look) })}
              aria-label={`Remove ${lookName(look)}`}
              className="rounded-full bg-ink px-3.5 py-1.5 font-bold text-bg"
            >
              {capitalized(lookName(look))} <span aria-hidden><span data-ui="glyph" data-glyph="close" aria-hidden="true">×</span></span>
            </Link>
          ))}
          <Link data-ui="button" data-variant="quiet" href="/creativity/looks" className="font-bold text-coral-ink">
            All looks and techniques
          </Link>
        </p>
      )}
      {q && (
        <p data-ui="notice" data-tone="info" className="text-sm text-ink-muted">
          {data.cards.length} post{data.cards.length === 1 ? "" : "s"} for “{q}”.{" "}
          <Link href={href({ ...query, q: undefined })} className="font-bold text-coral-ink">
            Clear search
          </Link>
        </p>
      )}
    </div>
  );
}
