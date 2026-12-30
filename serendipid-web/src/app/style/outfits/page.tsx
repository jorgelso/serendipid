import Link from "next/link";
import FeedbackChoice from "@/components/personal/FeedbackChoice";
import { Empty, LoadError, Pills } from "@/components/personal/Notices";
import OutfitFigure from "@/components/personal/OutfitFigure";
import OutfitPhotos from "@/components/personal/OutfitPhotos";
import OutfitsFor from "@/components/personal/OutfitsFor";
import OutfitView from "@/components/personal/OutfitView";
import ShopLinks from "@/components/personal/ShopLinks";
import { fetchStyleOutfits } from "@/lib/personal";
import { isWebAddress, one, withParams, type Params } from "@/lib/personalLabels";
import type { Outfit, OutfitView as View } from "@/types/personal";

const MARKS = [
  { value: "wear", label: "I would wear this" },
  { value: "not_me", label: "Not me" },
];
const WEATHER = ["hot", "mild", "cool", "cold", "rain"];
const CHIP = "rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-muted";
const WORN_BY = { men: "a woman", women: "a man" };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function OutfitCard({ outfit, mark, view }: { outfit: Outfit; mark: string | null; view: View }) {
  const core = (slot: string) => ["outer", "mid", "top", "bottom", "shoes"].includes(slot);
  const offList = outfit.audience === "men" && outfit.pieces.some((piece) => !piece.plan && !piece.owned && core(piece.slot));
  const photos = view === "photos" ? (outfit.photos ?? []) : [];
  const toBuy = outfit.pieces.filter((piece) => !piece.owned && (piece.buy ?? []).some((link) => isWebAddress(link.url)));
  return (
    <li data-ui="tile" className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className={`grid grid-cols-1 ${photos.length > 0 ? "sm:grid-cols-[15rem_1fr]" : "sm:grid-cols-[12.5rem_1fr]"}`}>
        {photos.length > 0 ? (
          <OutfitPhotos key={outfit.id} outfitId={outfit.id} title={outfit.title} audience={outfit.audience} photos={photos} />
        ) : (
          /* A fixed pale ground, in light and dark mode alike: cloth colours are only true against one. */
          <div data-ui="thumb" className="relative flex h-80 items-center justify-center bg-[#e9e2d6] px-1 py-3 sm:h-auto">
            <OutfitFigure id={outfit.id} pieces={outfit.pieces} label={`Drawing of the outfit: ${outfit.title}`} />
            {view === "photos" && <span data-ui="chip" data-kind="status" className="absolute bottom-2 left-2 right-2 rounded-lg bg-white/80 px-2 py-1 text-center text-[11px] font-bold text-neutral-700">No photo of this outfit yet</span>}
          </div>
        )}
        <div className="min-w-0 space-y-3 px-4 py-3.5">
          <p className="flex flex-wrap gap-1.5">
            <span data-ui="chip" data-kind="category" className={CHIP}>{outfit.register}</span>
            <span data-ui="chip" data-kind="category" className={CHIP}>{capital(outfit.occasion)}</span>
            {outfit.weather.map((weather) => (
              <span data-ui="chip" data-kind="tag" key={weather} className={CHIP}>
                {capital(weather)}
              </span>
            ))}
          </p>
          <h2 data-ui="heading" className="font-display text-lg font-semibold leading-snug">{outfit.title}</h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
            {outfit.palette.map((colour) => (
              <span key={colour.name} className="inline-flex items-center gap-1.5">
                <span className="h-3.5 w-3.5 rounded-full ring-1 ring-black/15" style={{ backgroundColor: colour.hex }} />
                {colour.name}
              </span>
            ))}
          </p>
          <ul className="space-y-1 text-sm leading-snug">
            {outfit.pieces.map((piece, index) => (
              <li key={index} className="flex gap-2">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full ring-1 ring-black/15" style={{ backgroundColor: piece.hex }} />
                <span>
                  {capital([piece.colour, piece.item].filter(Boolean).join(" "))}
                  {piece.material ? <span className="text-ink-muted">, {piece.material}</span> : null}
                  {piece.fit ? <span className="text-ink-muted"> ({piece.fit})</span> : null}
                  {piece.plan ? (
                    <Link data-ui="chip" data-kind="status" href={piece.garment ? `/style/plan#piece-${piece.garment}` : "/style/plan"} className="ml-1.5 whitespace-nowrap rounded-full bg-teal-soft px-1.5 py-0.5 text-[11px] font-bold text-teal-ink">
                      Buying list no. {piece.plan}
                    </Link>
                  ) : piece.owned ? (
                    <span data-ui="chip" data-kind="status" className="ml-1.5 whitespace-nowrap rounded-full bg-coral-soft px-1.5 py-0.5 text-[11px] font-bold text-coral-ink">Already yours</span>
                  ) : outfit.audience === "men" && core(piece.slot) ? (
                    <span data-ui="chip" data-kind="status" className="ml-1.5 whitespace-nowrap rounded-full bg-lavender-soft px-1.5 py-0.5 text-[11px] font-bold text-lavender-ink">Not on the list yet</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="space-y-2.5 border-t border-line px-4 py-3.5 text-sm leading-relaxed">
        <p>
          <span className="font-bold">Why this one: </span>
          {outfit.why}
        </p>
        <p>
          <span className="font-bold">How to wear it: </span>
          {outfit.wear}
        </p>
        {toBuy.length > 0 && (
          /* Open from the start on an outfit the owner said they would wear. */
          <details data-ui="disclosure" open={mark === "wear"}>
            <summary className="cursor-pointer font-bold text-ink-muted">Where to buy the pieces</summary>
            <ul className="mt-2 space-y-2">
              {toBuy.map((piece, index) => (
                <li key={index} className="text-sm leading-snug">
                  <span className="mr-2">{capital([piece.colour, piece.item].filter(Boolean).join(" "))}</span>
                  {piece.garment && (
                    <Link data-ui="chip" data-kind="status" href={`/style/plan#piece-${piece.garment}`} className="mr-1.5 whitespace-nowrap rounded-full bg-teal-soft px-2 py-0.5 text-[11px] font-bold text-teal-ink">
                      Pictures and prices
                    </Link>
                  )}
                  <ShopLinks links={piece.buy} />
                </li>
              ))}
            </ul>
            <p data-ui="hint" className="mt-2 text-xs text-ink-muted">Each name opens that shop&rsquo;s own search for the piece, so it shows what the shop has today.</p>
          </details>
        )}
        {outfit.after_piece > 0 && (
          <p className="text-xs text-ink-muted">
            You can make it once you have piece {outfit.after_piece} of the buying list{offList ? ", plus what is marked as not on the list yet" : ""}.
          </p>
        )}
        {outfit.sources.length > 0 && (
          <details data-ui="disclosure">
            <summary className="cursor-pointer font-bold text-ink-muted">
              From {outfit.sources.length} of your saved looks
              {outfit.sources.some((source) => source.translated) ? `, ${outfit.sources.filter((source) => source.translated).length} translated` : ""}
            </summary>
            <ul className="mt-2 space-y-2.5">
              {outfit.sources.map((source) => (
                <li data-ui="row" key={`${source.shortcode}-${source.look}`} className="flex gap-3">
                  {source.sheet && (
                    <Link href={`/post/${source.shortcode}`} className="shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img data-ui="thumb" src={`/api/personal/frames/${source.shortcode}/${source.sheet}`} alt="Frames of the saved post" loading="lazy" className="h-20 w-28 rounded-lg bg-surface-2 object-cover ring-1 ring-line" />
                    </Link>
                  )}
                  <p className="text-sm">
                    {source.translated && <span data-ui="chip" data-kind="status" className="mr-1.5 rounded-full bg-coral-soft px-1.5 py-0.5 text-[11px] font-bold text-coral-ink">Worn by {WORN_BY[outfit.audience]}: what carries over</span>}
                    {source.note}{" "}
                    <Link href={`/style/references?q=${source.shortcode}`} className="whitespace-nowrap font-bold text-ink-muted underline">
                      the look, piece by piece
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
        <FeedbackChoice section="style" kind="outfit" target={outfit.id} options={MARKS} initial={mark} />
      </div>
    </li>
  );
}

// Outfits a research session composed from the owner's taste: the saved looks,
// the pictures they added and their answers. Each is drawn from its own data,
// so what is on screen is exactly what is listed. The page makes nothing itself.
export default async function StyleOutfitsPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const current = { weather: one(params.weather), kind: one(params.kind), mark: one(params.mark) };
  let data;
  try {
    data = await fetchStyleOutfits();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const view: View = data.view ?? "drawing";
  const wanted = data.outfits.filter((outfit) => data.outfits_for === "both" || outfit.audience === data.outfits_for);
  const markOf = (outfit: Outfit) => data.marks[outfit.id]?.value ?? "";
  const shown = wanted.filter((outfit) => {
    if (current.weather && !outfit.weather.includes(current.weather)) return false;
    if (current.kind && outfit.register !== current.kind) return false;
    if (current.mark === "none") return !markOf(outfit);
    if (current.mark) return markOf(outfit) === current.mark;
    return true;
  });
  const registers = [...new Set(wanted.map((outfit) => outfit.register))];
  const translated = wanted.filter((outfit) => outfit.sources.some((source) => source.translated)).length;
  const count = (test: (outfit: Outfit) => boolean) => wanted.filter(test).length;
  const withPhoto = count((outfit) => (outfit.photos ?? []).length > 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <OutfitsFor key={data.outfits_for} initial={data.outfits_for} />
          <OutfitView key={view} initial={view} />
        </div>
        <p className="text-xs text-ink-muted">Both are saved. Looks worn by anyone else still count: they are read for colour, cloth and shape.</p>
      </div>
      {wanted.length === 0 ? (
        <Empty>
          {data.outfits.length === 0
            ? "No outfits have been made yet. A research session makes them from your saved looks, your pictures and your answers."
            : "No outfits have been made for this choice yet. The next research session reads it and makes them."}
        </Empty>
      ) : (
        <>
          <p data-ui="page-intro" className="mb-4 max-w-prose text-sm text-ink-muted">
            {wanted.length} outfits made from what you save and what you said. {translated > 0 ? `${translated} of them use a look worn by the other gender, translated. ` : ""}
            {view === "photos"
              ? `Photos: ${withPhoto} of these have a real picture of someone wearing the outfit or something close, found on the web or taken from your saved posts. Each outfit is written to say what its picture shows, and the words under the picture say what it shows and anything it leaves out. An outfit without a picture keeps its drawing. `
              : "The drawing is built from the same list of pieces you read beside it: a sketch of colours and proportions, not a photograph. "}
            Mark the ones you would wear and the ones you would not; the next session makes more of the first kind.
          </p>
          <div className="space-y-2">
            <Pills
              options={[{ value: "", label: "Any weather", count: wanted.length }, ...WEATHER.filter((w) => count((o) => o.weather.includes(w)) > 0).map((value) => ({ value, label: capital(value), count: count((o) => o.weather.includes(value)) }))]}
              current={current.weather}
              href={(weather) => withParams("/style/outfits", current, { weather })}
            />
            <Pills
              options={[{ value: "", label: "Every kind" }, ...registers.map((value) => ({ value, label: value, count: count((o) => o.register === value) }))]}
              current={current.kind}
              href={(kind) => withParams("/style/outfits", current, { kind })}
            />
            <Pills
              options={[
                { value: "", label: "Marked or not" },
                { value: "none", label: "Not marked yet" },
                { value: "wear", label: "I would wear this", count: count((o) => markOf(o) === "wear") },
                { value: "not_me", label: "Not me", count: count((o) => markOf(o) === "not_me") },
              ]}
              current={current.mark}
              href={(mark) => withParams("/style/outfits", current, { mark })}
            />
          </div>
          {shown.length === 0 && (
            <div className="mt-6">
              <Empty>Nothing here.</Empty>
            </div>
          )}
          <ul data-ui="grid" className="mt-6 grid gap-5 lg:grid-cols-2">
            {shown.map((outfit) => (
              <OutfitCard key={outfit.id} outfit={outfit} mark={markOf(outfit) || null} view={view} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
