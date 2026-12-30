import { isWebAddress } from "@/lib/personalLabels";
import type { ShopLink } from "@/types/personal";

/** Links to shops' own searches for one garment. The addresses come from the
 * research folder; only web addresses are shown, and each opens in a new tab. */
export default function ShopLinks({ links, className = "" }: { links: ShopLink[] | undefined; className?: string }) {
  const shown = (links ?? []).filter((link) => isWebAddress(link.url));
  if (shown.length === 0) return null;
  return (
    <span className={`inline-flex flex-wrap gap-1.5 ${className}`}>
      {shown.map((link) => (
        <a
          data-ui="chip" data-kind="tag"
          key={link.url}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className="whitespace-nowrap rounded-full border border-line px-2 py-0.5 text-[11px] font-bold text-ink-muted transition-colors hover:border-ink hover:text-ink"
        >
          {link.store}
        </a>
      ))}
    </span>
  );
}
