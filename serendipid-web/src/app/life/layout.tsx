import { LoadError, NotSetUp } from "@/components/personal/Notices";
import SectionTabs from "@/components/personal/SectionTabs";
import { fetchPersonalStatus } from "@/lib/personal";

const TABS = [
  { href: "/life", label: "Now" },
  { href: "/life/plan", label: "Plan" },
  { href: "/life/library", label: "Library" },
  { href: "/life/claims", label: "Checked claims" },
  { href: "/life/questions", label: "Questions" },
];

export default async function LifeLayout({ children }: { children: React.ReactNode }) {
  let available = false;
  let failure: unknown = null;
  try {
    available = (await fetchPersonalStatus()).available;
  } catch (error) {
    failure = error;
  }
  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <h1 className="font-display text-3xl font-semibold">Life</h1>
      {failure ? (
        <div className="mt-6">
          <LoadError error={failure} />
        </div>
      ) : available ? (
        <>
          <SectionTabs label="Life" tabs={TABS} />
          {children}
        </>
      ) : (
        <NotSetUp />
      )}
    </div>
  );
}
