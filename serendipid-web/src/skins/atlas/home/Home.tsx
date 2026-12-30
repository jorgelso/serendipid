import type { HomeViewProps } from "../../types";
import { atlasPosts, loadArchive, rulerMonths } from "../server/archive";
import HomePlate from "./HomePlate";

/** Home: the plate of a month, what is recommended pinned above it, the same
 * saves as a list in the ledger, and the ruler of months to travel by. */
export default async function Home({ feed, errorMessage }: HomeViewProps) {
  if (!feed) {
    return (
      <div data-ui="page">
        <h1 data-ui="page-title">Your feed</h1>
        <p data-ui="notice" data-tone="danger" className="mt-6">
          {errorMessage}
        </p>
      </div>
    );
  }
  const archive = await loadArchive();
  const newest = archive.months.at(-1);
  const month = await atlasPosts((newest?.posts ?? []).slice().reverse(), archive);
  return (
    <HomePlate
      // A rescan starts the plate over, as it does the plain feed.
      key={feed.fetchedAt ?? "initial"}
      months={rulerMonths(archive)}
      from={archive.from}
      newest={month}
    />
  );
}
