import LazyPostList from "./LazyPostList";

export default function MoreSection({
  groupedShortcodesByCategory,
}: {
  groupedShortcodesByCategory: Record<string, string[]>;
}) {
  const categories = Object.keys(groupedShortcodesByCategory).sort();
  const total = categories.reduce((sum, c) => sum + groupedShortcodesByCategory[c].length, 0);

  if (total === 0) return null;

  return (
    <details data-ui="panel" className="rounded-2xl border border-line bg-surface">
      <summary className="cursor-pointer select-none list-none flex items-center gap-3 px-5 py-4">
        <span aria-hidden className="text-ink-muted">
          <span data-ui="glyph" data-glyph="caret" aria-hidden="true">&#9656;</span>
        </span>
        <span className="font-display font-semibold text-lg">Everything else</span>
        <span data-ui="chip" data-kind="count" className="ml-auto text-[11px] font-bold uppercase tracking-wide text-ink-muted">
          {total} not yet part of a theme
        </span>
      </summary>
      <div className="border-t border-line px-5 py-4 space-y-1">
        {categories.map((category) => (
          <LazyPostList
            key={category}
            label={category}
            shortcodes={groupedShortcodesByCategory[category]}
            variant="category"
          />
        ))}
      </div>
    </details>
  );
}
