import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { Empty, LoadError } from "@/components/personal/Notices";
import PersonalDoc, { LabelKey, postsNamedIn } from "@/components/personal/PersonalDoc";
import ShopLinks from "@/components/personal/ShopLinks";
import TextFeedback from "@/components/personal/TextFeedback";
import { fetchPersonalDocument, fetchStylePieces } from "@/lib/personal";
import { isWebAddress } from "@/lib/personalLabels";
import { loadPostNames } from "@/lib/postNames";
import type { BuyingPiece, PieceProduct } from "@/types/personal";

function Product({ pieceId, product }: { pieceId: string; product: PieceProduct }) {
  return (
    <li data-ui="tile" className="w-40 shrink-0 sm:w-44">
      <a href={product.url} target="_blank" rel="noopener noreferrer" className="group block">
        {product.image ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            data-ui="thumb"
            src={`/api/personal/piece-images/${encodeURIComponent(pieceId)}/${encodeURIComponent(product.image)}`}
            alt={product.title ?? "Product picture"}
            loading="lazy"
            className="h-48 w-full rounded-xl bg-white object-contain ring-1 ring-line transition-opacity group-hover:opacity-90"
          />
        ) : (
          <span className="flex h-48 w-full items-center justify-center rounded-xl bg-surface-2 px-3 text-center text-xs font-bold text-ink-muted ring-1 ring-line">
            No picture kept. Open the page to see it.
          </span>
        )}
        <span className="mt-1.5 block text-xs font-bold text-ink-muted">{product.store ?? product.site}</span>
        <span className="block text-sm leading-snug group-hover:underline">{product.title ?? product.site}</span>
      </a>
      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm">
        {product.price && <span className="font-bold">{product.price}</span>}
        {product.second_hand && <span data-ui="chip" data-kind="status" className="rounded-full bg-lavender-soft px-1.5 py-0.5 text-[11px] font-bold text-lavender-ink">Second hand</span>}
        {!product.opened && <span data-ui="chip" data-kind="status" className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[11px] font-bold text-ink-muted">Page not opened</span>}
      </p>
      {product.note && <p data-ui="hint" className="mt-1 text-xs leading-snug text-ink-muted">{product.note}</p>}
    </li>
  );
}

function Piece({ piece, found }: { piece: BuyingPiece; found: string | null }) {
  const products = (piece.products ?? []).filter((product) => isWebAddress(product.url));
  const links = piece.links ?? [];
  return (
    <li data-ui="row" id={`piece-${piece.id}`} className="scroll-mt-24 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 data-ui="heading" className="text-base font-bold">
          <span className="mr-2 text-ink-muted">{piece.n}</span>
          {piece.title}
        </h3>
        <FeedbackChoice
          section="style"
          kind="piece"
          target={piece.id}
          initial={found}
          options={[
            { value: "found", label: "Have it" },
            { value: "skip", label: "Not for me" },
          ]}
        />
      </div>
      {piece.what && <p data-ui="hint" className="mt-1 max-w-prose text-sm text-ink-muted">{piece.what}</p>}
      {products.length > 0 && (
        <ul data-ui="grid" className="mt-3 flex gap-3 overflow-x-auto pb-2">
          {products.map((product) => (
            <Product key={product.url} pieceId={piece.id} product={product} />
          ))}
        </ul>
      )}
      {links.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span className="font-bold">{products.length > 0 ? "More like it:" : "Search for it:"}</span>
          <ShopLinks links={links} />
        </p>
      )}
    </li>
  );
}

export default async function WardrobePlanPage() {
  let plan, list;
  try {
    [plan, list] = await Promise.all([fetchPersonalDocument("wardrobe_plan"), fetchStylePieces()]);
  } catch (error) {
    return <LoadError error={error} />;
  }
  if (!plan) return <Empty>No wardrobe plan has been written yet.</Empty>;
  const names = await loadPostNames(postsNamedIn(plan.body), new Map());
  const withProducts = list.pieces.some((piece) => (piece.products ?? []).length > 0);
  return (
    <>
      {list.pieces.length > 0 && (
        <section data-ui="section" className="mb-8 rounded-2xl border border-line bg-surface px-4 py-4 sm:px-5">
          <h2 data-ui="heading" className="font-display text-lg font-semibold">The buying list</h2>
          <p data-ui="hint" className="mt-1 max-w-prose text-sm text-ink-muted">
            In the order the plan gives, one at a time.{" "}
            {withProducts
              ? "Each product was found by a research session on the day the plan was written: prices and stock change, so the shop's page has the last word. A product marked \u201cPage not opened\u201d was seen in a search result only."
              : "What to look for in each is in the plan below."}
          </p>
          <ol className="mt-2 divide-y divide-line">
            {list.pieces.map((piece) => (
              <Piece key={piece.id} piece={piece} found={list.found[piece.id]?.value ?? null} />
            ))}
          </ol>
        </section>
      )}
      <p data-ui="page-intro" className="mb-2 text-sm text-ink-muted">
        Version {plan.version}, written {plan.updated}.
      </p>
      <LabelKey />
      <PersonalDoc text={plan.body} names={names} contents />
      <section data-ui="section" className="mt-10 max-w-[46rem] border-t border-line pt-6">
        <h2 data-ui="heading" className="mb-1 font-display text-lg font-semibold">Something wrong, or changed?</h2>
        <p className="mb-2 text-sm text-ink-muted">A piece that did not suit you, a shop that was not what the plan says, a budget.</p>
        <TextFeedback section="style" kind="note" placeholder="Write it as you would say it" button="Send" rows={3} />
      </section>
    </>
  );
}
