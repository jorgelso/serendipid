import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// The models write one long line with the names of its parts in it
// ("Main theme:** ..."). It is cut at those names, which become small labels.
const NAME = /([A-Z][A-Za-z/&' -]{2,40}):\*\*\s*/;
const clean = (text: string) =>
  text
    .replace(/\*\*|```/g, "")
    .replace(/\s+-\s+(?=[A-Z])/g, " ")
    .replace(/^[-–•]\s*/, "")
    .trim();

/** What a model wrote about a save, in its parts. */
export function Summary({ text, className }: { text: string; className?: string }) {
  const [opening, ...rest] = text
    .trim()
    .replace(/^Classification:\s*[A-Za-z_ ]+\.?\**\s*/i, "")
    .split(NAME);
  const parts = rest.flatMap((name, i) => (i % 2 ? [] : [{ name: name.toLowerCase(), text: clean(rest[i + 1] ?? "") }]));
  return (
    <>
      {clean(opening) && <p className={className}>{clean(opening)}</p>}
      {parts.map((part, i) => (
        <div key={i}>
          <h3 className="atl-sum-label">{part.name}</h3>
          <p className={className}>{part.text}</p>
        </div>
      ))}
    </>
  );
}

const label: Components["h1"] = ({ children }) => <h4 className="atl-sum-label">{children}</h4>;
const COMPONENTS: Components = {
  h1: label,
  h2: label,
  h3: label,
  h4: label,
  h5: label,
  h6: label,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

/** The longer analyses, which are written with headings and lists. */
export function Prose({ text }: { text: string }) {
  return (
    <div className="atl-prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
