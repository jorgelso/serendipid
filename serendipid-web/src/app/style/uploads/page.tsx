import { LoadError, Pills } from "@/components/personal/Notices";
import StyleUploader, { UploadCard } from "@/components/personal/StyleUploader";
import { fetchStyleUploads } from "@/lib/personal";
import { one, withParams, type Params } from "@/lib/personalLabels";
import type { UploadKind } from "@/types/personal";

// Pictures the owner adds: looks they like, and clothes they own. The app
// only stores them; a research session reads them later and writes what it
// saw beside each one.
export default async function StyleUploadsPage({ searchParams }: { searchParams: Params }) {
  const kind: UploadKind = one((await searchParams).kind) === "own" ? "own" : "reference";
  let uploads;
  try {
    uploads = await fetchStyleUploads();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const shown = uploads.filter((upload) => upload.kind === kind);
  const unread = shown.filter((upload) => !upload.analysed_at).length;
  const count = (wanted: UploadKind) => uploads.filter((upload) => upload.kind === wanted).length;
  return (
    <>
      <div className="mb-4">
        <Pills
          options={[
            { value: "reference", label: "Looks I like", count: count("reference") },
            { value: "own", label: "What I own", count: count("own") },
          ]}
          current={kind}
          href={(value) => withParams("/style/uploads", {}, { kind: value === "reference" ? "" : value })}
        />
      </div>
      <p data-ui="page-intro" className="mb-4 max-w-prose text-sm text-ink-muted">
        {kind === "reference"
          ? "Add pictures of clothes and looks you like, from anywhere: screenshots, photos, a film still. It does not matter who wears them: a look worn by someone whose clothes you would not wear is still read for its colours and where they sit, its cloth, its shoes and its shape. They are kept with your saved posts' findings, and the next research session uses both to understand your taste and to make more outfits."
          : "Add photos of what you already own: hanging clothes, folded clothes, shoes. The next research session will use them to see what the buying list can skip and which outfits you can already make."}
      </p>
      <div className="max-w-[46rem]">
        <StyleUploader key={kind} kind={kind} />
      </div>
      {shown.length > 0 && (
        <>
          <h2 data-ui="heading" className="mt-10 mb-1 font-display text-lg font-semibold">
            {shown.length} {shown.length === 1 ? "picture" : "pictures"}
          </h2>
          <p className="mb-4 text-sm text-ink-muted">{unread > 0 ? `${unread} not read by a research session yet.` : "All read."}</p>
          <ul data-ui="grid" className="columns-2 gap-4 space-y-4 md:columns-3 lg:columns-4">
            {shown.map((upload) => (
              <UploadCard key={upload.id} upload={upload} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
