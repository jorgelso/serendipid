import Link from "next/link";
import { notFound } from "next/navigation";
import { GroupCard, IdeaCard, PairRow } from "@/components/ManualLinks";
import { fetchManualPost, SerendipidApiError } from "@/lib/apiClient";
import { BASIS_LABELS, capitalized, clock, craftLabel, creativeHref, ROLE_LABELS } from "@/lib/creativeLabels";
import { shortcodesIn } from "@/lib/manual";
import { loadPostNames } from "@/lib/postNames";
import type { CreativeBasis, CreativePlace, ManualPost, ManualResearch } from "@/types/domain";

const ROWS = "mt-3 divide-y divide-line border-y border-line [&>li]:py-3 text-[15px] leading-relaxed";

const STATUS: Record<ManualResearch["steps"][number]["status"], string> = {
  confirmed_by_maker: "The maker says so",
  documented_method: "A documented way to get this look",
  proposed_reproduction: "A guess at how to get this look",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section data-ui="section" className="mt-10">
      <h3 data-ui="heading" className="font-display text-xl font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Statement({ shortcode, basis, where, children }: { shortcode: string; basis: CreativeBasis; where: CreativePlace; children: React.ReactNode }) {
  const place = where.t?.length ? clock(where.t[0]) : where.slide?.length ? `Slide ${where.slide[0]}` : null;
  return (
    <li data-ui="row">
      {children}
      <span className="mt-1 flex gap-2 text-xs text-ink-muted">
        <span data-ui="chip" data-kind="status" className="font-bold">{BASIS_LABELS[basis]}</span>
        {place && (
          <Link href={creativeHref(shortcode, where)} className="font-bold text-coral-ink">
            {place}
          </Link>
        )}
      </span>
    </li>
  );
}

function Research({ research }: { research: ManualResearch }) {
  const sources = new Map(research.sources.map((source) => [source.id, source]));
  return (
    <Section title="How it was made">
      <p className="mt-2 max-w-prose text-[15px] leading-relaxed">{research.short_answer}</p>
      {research.maker_says.length > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">What the maker says</h4>
          <ul className="mt-1.5 space-y-2 text-sm leading-relaxed">
            {research.maker_says.map((said) => (
              <li key={said.what}>
                {said.what} <q className="italic text-ink-muted">{said.quote}</q>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4 className="mt-5 text-sm font-bold">What you need to film or photograph</h4>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed">
        {research.material.map((item) => (
          <li key={item.what}>
            <span className="font-bold">{item.what}:</span> {item.how_many}. {item.kind_and_style}
          </li>
        ))}
      </ul>
      <h4 className="mt-5 text-sm font-bold">Steps</h4>
      <ol className={ROWS}>
        {research.steps.map((step) => (
          <li data-ui="row" key={step.do}>
            {step.do}
            {step.settings && <span className="mt-1 block text-sm text-ink-muted">{step.settings}</span>}
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <span data-ui="chip" data-kind="status" className={`font-bold ${step.status === "proposed_reproduction" ? "text-yellow-ink" : "text-teal-ink"}`}>
                {STATUS[step.status]}
              </span>
              {step.sources.map((id) => {
                const source = sources.get(id);
                return (
                  source && (
                    <a key={id} href={source.url} target="_blank" rel="noreferrer" className="text-coral-ink hover:underline">
                      {source.publisher || source.title}
                    </a>
                  )
                );
              })}
            </span>
          </li>
        ))}
      </ol>
      <h4 className="mt-5 text-sm font-bold">A small version</h4>
      <p className="mt-1 max-w-prose text-sm leading-relaxed">{research.small_version}</p>
      <h4 className="mt-5 text-sm font-bold">The full version</h4>
      <p className="mt-1 max-w-prose text-sm leading-relaxed">{research.full_version}</p>
      {research.not_settled.length > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">Not settled</h4>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-ink-muted">
            {research.not_settled.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

export default async function ManualPostPage(props: PageProps<"/creativity/manual/[shortcode]">) {
  const { shortcode } = await props.params;
  let data: ManualPost;
  try {
    data = await fetchManualPost(shortcode);
  } catch (err) {
    if (err instanceof SerendipidApiError && err.status === 404) notFound();
    return (
      <div data-ui="notice" data-tone="danger" className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-coral-ink">
        {err instanceof SerendipidApiError ? err.message : "Something went wrong loading this post."}
      </div>
    );
  }

  const { record, research, note, ideas, pairs, groups } = data;
  const { steps, needs, unknown } = record.how_to_make;
  const names = await loadPostNames([shortcode, ...shortcodesIn(data)], new Map([[shortcode, record.one_line]]));
  const thumbnail = names.get(shortcode)?.thumbnail;
  const evidence = (entry: { basis: CreativeBasis; where: CreativePlace }) => ({ shortcode, basis: entry.basis, where: entry.where });

  return (
    <div className="max-w-3xl">
      <p className="text-sm">
        <Link href="/creativity/manual" className="font-bold text-coral-ink">
          Analysed by hand
        </Link>
      </p>
      <div className="mt-4 flex gap-5">
        {thumbnail && (
          // eslint-disable-next-line @next/next/no-img-element
          <img data-ui="thumb" src={thumbnail} alt="" className="h-44 w-36 shrink-0 rounded-2xl object-cover" />
        )}
        <div>
          <h2 data-ui="heading" className="font-display text-xl font-semibold leading-snug">{record.one_line}</h2>
          <p className="mt-2 text-sm text-ink-muted">{[ROLE_LABELS[record.role], ...record.disciplines.map(craftLabel)].join(", ")}</p>
          <p className="mt-2 text-sm">
            <Link href={creativeHref(shortcode)} className="font-bold text-coral-ink">
              What the app says about it
            </Link>
          </p>
        </div>
      </div>
      {note && (
        <p data-ui="panel" className="mt-6 max-w-prose rounded-2xl bg-surface-2 px-4 py-3 text-sm leading-relaxed">
          <span className="font-bold">You wrote:</span> {note}
        </p>
      )}

      {research && <Research research={research} />}

      <Section title="What makes it work">
        <ul className={ROWS}>
          {record.claims.map((claim) => (
            <Statement key={claim.claim} {...evidence(claim)}>
              <span className="font-bold">{capitalized(claim.aspect)}.</span> {claim.claim}
            </Statement>
          ))}
        </ul>
      </Section>
      {record.techniques.length > 0 && (
        <Section title="Techniques">
          <ul className={ROWS}>
            {record.techniques.map((technique) => (
              <Statement key={technique.name} {...evidence(technique)}>
                <span className="font-bold">{technique.name}.</span> {technique.evidence}
              </Statement>
            ))}
          </ul>
        </Section>
      )}
      {steps.length > 0 && (
        <Section title="Steps">
          <ol className={ROWS}>
            {steps.map((step) => (
              <Statement key={step.step} {...evidence(step)}>
                {step.step}
              </Statement>
            ))}
          </ol>
          {needs.length > 0 && <p className="mt-3 text-sm text-ink-muted">Needs: {needs.map((need) => need.item).join("; ")}.</p>}
          {unknown.length > 0 && <p className="mt-2 text-sm text-ink-muted">Not known: {unknown.join("; ")}.</p>}
        </Section>
      )}
      {record.offers.length > 0 && (
        <Section title="What you could borrow">
          <ul className={ROWS}>
            {record.offers.map((offer) => (
              <Statement key={offer.gives} {...evidence(offer)}>
                {offer.gives}
              </Statement>
            ))}
          </ul>
        </Section>
      )}
      {ideas.length > 0 && (
        <Section title="Ideas that use it">
          <div data-ui="grid" className="mt-3 grid items-start gap-4 sm:grid-cols-2">
            {ideas.map((idea) => (
              <IdeaCard key={idea.id} idea={idea} names={names} />
            ))}
          </div>
        </Section>
      )}
      {(pairs.length > 0 || groups.length > 0) && (
        <Section title="Linked posts">
          {pairs.length > 0 && (
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {pairs.map((pair) => (
                <PairRow key={`${pair.start}${pair.other}${pair.need}`} pair={pair} names={names} />
              ))}
            </ul>
          )}
          <div data-ui="grid" className="mt-4 grid items-start gap-4 sm:grid-cols-2">
            {groups.map((group) => (
              <GroupCard key={group.id} group={group} names={names} />
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
