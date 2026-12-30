import Link from "next/link";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { PostNames } from "@/lib/postNames";

// The written results (plans, profiles) say where every statement comes from
// with a label: [saved: <posts>], [research: <claims or reports>],
// [synthesis], [assumption]. Some files write the label in backticks and some
// do not; tidy() makes them all inline code, which the renderer below turns
// into a picture link, a link to the checked claim, or a small chip.
const LABEL = /`?(\[(?:saved|research|synthesis|assumption)(?::[^\]\n]*)?\])`?/g;
const PARTS = /^\[(saved|research|synthesis|assumption)(?::\s*(.*))?\]$/;
const SHORTCODE = /^[A-Za-z0-9_-]{6,}$/;
const CLAIM = /^[a-z_]+-C\d+$/;

function tidy(text: string): string {
  return text.replace(LABEL, "`$1`");
}

/** The posts a document names, for loading their pictures. */
export function postsNamedIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\[saved:\s*([^\]\n]*)\]/g)) {
    for (const part of match[1].split(/[,;]/)) {
      const code = part.trim();
      if (SHORTCODE.test(code) && !code.includes("/")) found.add(code);
    }
  }
  return [...found];
}

function plain(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plain).join("");
  if (node && typeof node === "object" && "props" in node) return plain((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const CHIP = "mx-0.5 inline-block whitespace-nowrap rounded-full px-1.5 py-px align-middle text-[11px] font-bold";

function Label({ kind, detail, names }: { kind: string; detail: string; names?: PostNames }) {
  if (kind === "synthesis") return <span data-ui="chip" data-kind="status" className={`${CHIP} bg-surface-2 text-ink-muted`} title="Our own reasoning from the two">reasoning</span>;
  if (kind === "assumption") return <span data-ui="chip" data-kind="status" className={`${CHIP} bg-yellow-soft text-yellow-ink`} title="A guess about you. Correct it under Questions.">assumption</span>;
  const parts = detail.split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (kind === "research") {
    return (
      <>
        {parts.map((part) =>
          CLAIM.test(part) ? (
            <Link data-ui="chip" data-kind="status" key={part} href={`/life/claims?q=${part}`} className={`${CHIP} bg-teal-soft text-teal-ink hover:underline`} title="A checked claim. Open it.">
              checked
            </Link>
          ) : (
            <span data-ui="chip" data-kind="status" key={part} className={`${CHIP} bg-teal-soft text-teal-ink`} title={`Research report: ${part}`}>
              research
            </span>
          )
        )}
      </>
    );
  }
  return (
    <>
      {parts.map((part) => {
        const post = names?.get(part);
        if (!post) {
          return (
            <span data-ui="chip" data-kind="tag" key={part} className={`${CHIP} bg-surface-2 text-ink-muted`} title={part}>
              saved
            </span>
          );
        }
        return (
          <Link key={part} href={`/post/${part}`} title={post.text} className="mx-0.5 inline-block align-middle">
            {post.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-ui="thumb" src={post.thumbnail} alt={post.text} loading="lazy" className="h-9 w-7 rounded-md object-cover ring-1 ring-line hover:ring-coral" />
            ) : (
              <span data-ui="chip" data-kind="tag" className={`${CHIP} bg-coral-soft text-coral-ink`}>post</span>
            )}
          </Link>
        );
      })}
    </>
  );
}

function components(names?: PostNames): Components {
  return {
    h1: () => null,
    h2: ({ children }) => (
      <h2 data-ui="heading" id={slug(plain(children))} className="mt-10 mb-3 scroll-mt-24 font-display text-xl font-semibold first:mt-0">
        {children}
      </h2>
    ),
    h3: ({ children }) => <h3 data-ui="heading" className="mt-6 mb-2 font-display text-lg font-semibold">{children}</h3>,
    h4: ({ children }) => <h4 data-ui="heading" className="mt-4 mb-1 font-bold">{children}</h4>,
    p: ({ children }) => <p className="mb-3 leading-relaxed">{children}</p>,
    strong: ({ children }) => <strong className="font-bold text-ink">{children}</strong>,
    ul: ({ children }) => <ul className="mb-3 list-disc space-y-1.5 pl-5">{children}</ul>,
    ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1.5 pl-5">{children}</ol>,
    li: ({ children }) => <li className="leading-relaxed">{children}</li>,
    hr: () => <hr className="my-8 border-line" />,
    blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-coral pl-3 text-ink-muted">{children}</blockquote>,
    a: ({ children, href }) => (
      <a href={href} target="_blank" rel="noreferrer" className="text-coral-ink underline">
        {children}
      </a>
    ),
    table: ({ children }) => (
      <div className="mb-4 overflow-x-auto">
        <table data-ui="table" className="w-full border-collapse text-sm">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border-b-2 border-line px-2 py-1.5 text-left align-bottom font-bold">{children}</th>,
    td: ({ children }) => <td className="border-b border-line px-2 py-1.5 align-top">{children}</td>,
    code: ({ children }) => {
      const label = String(children).match(PARTS);
      if (label) return <Label kind={label[1]} detail={label[2] ?? ""} names={names} />;
      return <code className="rounded bg-surface-2 px-1 py-0.5 text-[13px]">{children}</code>;
    },
  };
}

/** A written result as a page. `names` gives the posts it cites a picture and a link. */
export default function PersonalDoc({ text, names, contents = false }: { text: string; names?: PostNames; contents?: boolean }) {
  const headings = contents ? [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim()) : [];
  return (
    <div data-ui="prose" className="max-w-[46rem]">
      {headings.length > 3 && (
        <details data-ui="panel" className="mb-6 rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
          <summary className="cursor-pointer font-bold">On this page</summary>
          <ol className="mt-2 space-y-1">
            {headings.map((heading) => (
              <li key={heading}>
                <a href={`#${slug(heading)}`} className="text-ink-muted hover:text-coral-ink">
                  {heading}
                </a>
              </li>
            ))}
          </ol>
        </details>
      )}
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components(names)}>
        {tidy(text)}
      </ReactMarkdown>
    </div>
  );
}

/** What the small labels in a document mean. */
export function LabelKey() {
  return (
    <p className="mb-6 max-w-[46rem] text-xs text-ink-muted">
      A small picture is one of your saved posts. <span data-ui="chip" data-kind="status" className={`${CHIP} bg-teal-soft text-teal-ink`}>checked</span> opens a claim that was checked
      against sources, <span data-ui="chip" data-kind="status" className={`${CHIP} bg-teal-soft text-teal-ink`}>research</span> is outside research,{" "}
      <span data-ui="chip" data-kind="status" className={`${CHIP} bg-surface-2 text-ink-muted`}>reasoning</span> is a conclusion drawn from both, and{" "}
      <span data-ui="chip" data-kind="status" className={`${CHIP} bg-yellow-soft text-yellow-ink`}>assumption</span> is a guess about you that you can correct under Questions.
    </p>
  );
}
