import CreativeLimitForm from "@/components/CreativeLimitForm";
import { fetchCreativeSpend, SerendipidApiError } from "@/lib/apiClient";
import { usd } from "@/lib/creativeLabels";
import type { CreativeSpend } from "@/types/domain";

// The costs come from the backend on every request.
export const dynamic = "force-dynamic";

const WORK: Record<CreativeSpend["spend"][number]["what"], string> = {
  look: "Analysing posts",
  ideas: "Writing project ideas",
  research: "Finding things out on the web",
  lost: "Requests without an answer, counted at the most they can cost",
  sort: "Sorting new posts by their text",
  frames: "Sorting new posts by their frames",
  index: "Preparing search",
  names: "Naming techniques",
};

export default async function CostsPage() {
  let data: CreativeSpend;
  try {
    data = await fetchCreativeSpend();
  } catch (err) {
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading the costs."}
      </div>
    );
  }

  const { spend, spent_usd, reserved_usd, limit_usd } = data;
  const months = [...new Set(spend.map((row) => row.month))];
  return (
    <div className="max-w-2xl">
      <p data-ui="stat" className="font-display text-3xl font-semibold">
        {usd(spent_usd)} <span className="text-lg text-ink-muted">of {usd(limit_usd)} this month</span>
      </p>
      <p data-ui="page-intro" className="mt-2 text-sm text-ink-muted">
        {reserved_usd > 0 && `Up to ${usd(reserved_usd)} more is reserved for work in progress. `}
        At the limit, new work waits. A limit of 0 turns the paid work of this section off. The rest of the app is not
        counted here.
      </p>
      <div className="mt-5">
        <CreativeLimitForm key={limit_usd} limit={limit_usd} />
      </div>

      {months.map((month) => {
        const rows = spend.filter((row) => row.month === month);
        return (
          <section data-ui="section" key={month} className="mt-8 overflow-x-auto">
            <h2 data-ui="heading" className="font-display text-lg font-semibold">
              {new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" })}
            </h2>
            <table data-ui="table" className="mt-2 w-full text-left text-sm">
              <thead className="text-ink-muted">
                <tr className="[&>th]:py-1.5 [&>th]:pr-4 [&>th]:font-normal">
                  <th>Work</th>
                  <th>Model</th>
                  <th className="text-right">Requests</th>
                  <th className="text-right">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line border-y border-line tabular-nums">
                {rows.map((row) => (
                  <tr data-ui="row" key={`${row.what}${row.model}`} className="[&>td]:py-2 [&>td]:pr-4">
                    <td>{WORK[row.what]}</td>
                    <td className="text-ink-muted">{row.model}</td>
                    <td className="text-right">{row.calls}</td>
                    <td className="text-right">{usd(row.usd)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr data-ui="row" className="font-bold [&>td]:py-2 [&>td]:pr-4">
                  <td colSpan={3}>Total</td>
                  <td className="text-right">{usd(rows.reduce((sum, row) => sum + row.usd, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </section>
        );
      })}
      {months.length === 0 && <p data-ui="notice" data-tone="empty" className="mt-8 text-sm text-ink-muted">Nothing spent yet.</p>}
    </div>
  );
}
