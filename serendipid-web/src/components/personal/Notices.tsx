import Link from "next/link";
import { SerendipidApiError } from "@/lib/apiClient";
import type { PostNames } from "@/lib/postNames";

export function NotSetUp() {
  return (
    <div data-ui="notice" data-tone="info" className="mt-6 max-w-prose rounded-2xl border border-line bg-surface px-5 py-4 text-sm leading-relaxed">
      <p className="font-bold">This section is not set up on this backend.</p>
      <p className="mt-2 text-ink-muted">
        It shows research that a coding-agent session writes into a folder of its own; the app itself never calls a model for it. Set{" "}
        <code className="rounded bg-surface-2 px-1">PERSONAL_DIR</code> in <code className="rounded bg-surface-2 px-1">backend/.env</code> to that
        folder and restart the backend.
      </p>
    </div>
  );
}

export function LoadError({ error }: { error: unknown }) {
  return (
    <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
      {error instanceof SerendipidApiError ? error.message : "Something went wrong loading this page."}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p data-ui="notice" data-tone="empty" className="rounded-2xl border border-dashed border-line px-5 py-8 text-center text-sm text-ink-muted">{children}</p>;
}

/** Small pictures of the saved posts something rests on. */
export function PostThumbs({ shortcodes, names, max = 6 }: { shortcodes: string[]; names: PostNames; max?: number }) {
  const shown = shortcodes.filter((code) => names.has(code));
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.slice(0, max).map((code) => {
        const post = names.get(code)!;
        return (
          <Link key={code} href={`/post/${code}`} title={post.text}>
            {post.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-ui="thumb" src={post.thumbnail} alt={post.text} loading="lazy" className="h-12 w-9 rounded-md object-cover ring-1 ring-line hover:ring-coral" />
            ) : (
              <span data-ui="chip" data-kind="tag" className="rounded-full bg-surface-2 px-2 py-1 text-xs font-bold text-ink-muted">post</span>
            )}
          </Link>
        );
      })}
      {shown.length > max && <span data-ui="chip" data-kind="count" className="text-xs text-ink-muted">and {shown.length - max} more</span>}
    </div>
  );
}

/** Filter links kept in the address, so a filtered view can be reloaded or sent to the phone. */
export function Pills({ options, current, href }: { options: { value: string; label: string; count?: number }[]; current: string; href: (value: string) => string }) {
  return (
    <div data-ui="filters" className="-mx-5 flex gap-1.5 overflow-x-auto px-5 sm:mx-0 sm:flex-wrap sm:px-0">
      {options.map((option) => (
        <Link data-ui="filter"
          key={option.value}
          href={href(option.value)}
          scroll={false}
          aria-current={option.value === current ? "true" : undefined}
          className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-bold transition-colors ${
            option.value === current ? "bg-ink text-bg" : "bg-surface-2 text-ink-muted hover:text-ink"
          }`}
        >
          {option.label}
          {option.count !== undefined && <span data-ui="chip" data-kind="count" className="ml-1.5 font-normal">{option.count}</span>}
        </Link>
      ))}
    </div>
  );
}
