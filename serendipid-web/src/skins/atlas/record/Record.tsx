import ResearchPanel from "@/components/ResearchPanel";
import { fetchCreativeLibrary } from "@/lib/apiClient";
import type { RecordViewProps } from "../../types";
import { splitTitle } from "../lib/words";
import { atlasPosts, loadArchive } from "../server/archive";
import RecordSheet from "./RecordSheet";

const AROUND = 12;

/** One reference of the Library and everything that was found in it. */
export default async function Record({ post, creative, initialJump, lookUsd, names, research }: RecordViewProps) {
  const id = post.shortcode;
  const [archive, library] = await Promise.all([loadArchive(), fetchCreativeLibrary().catch(() => null)]);
  // The records in the order of the Library, newest saved first.
  const analysed = new Set(library?.posts.filter((entry) => entry.role !== null).map((entry) => entry.shortcode));
  const line = archive.posts.filter((other) => analysed.has(other.shortcode) || other.shortcode === id);
  const at = line.findIndex((other) => other.shortcode === id);
  const start = Math.max(0, Math.min(at - AROUND / 2, line.length - AROUND));
  const around = line.slice(start, start + AROUND);
  const drawn = await atlasPosts([archive.byId.get(id) ?? post, ...around], archive);
  const [print, ...prints] = drawn;
  const next = (by: number) => prints[at - start + by] ?? null;
  return (
    <RecordSheet
      key={`${id}${creative.created_at}`}
      post={post}
      print={print}
      creative={creative}
      initialJump={initialJump}
      lookUsd={lookUsd}
      titles={Object.fromEntries([...names.keys()].map((other) => [other, splitTitle(archive.byId.get(other)?.title ?? "").head]))}
      place={creative.record ? at + 1 : 0}
      total={line.length}
      before={next(-1)}
      after={next(1)}
      around={prints}
      research={
        research && (
          <div key="find" className="atl-paper atl-rec-find">
            <p className="atl-rec-find-say">Looks on the web for how this was made and how to do it yourself. Every source is read again by a second model before it is shown.</p>
            <ResearchPanel target={{ shortcode: id }} list={research} />
          </div>
        )
      }
    />
  );
}
