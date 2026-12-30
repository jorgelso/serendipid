import { LoadError, NotSetUp } from "@/components/personal/Notices";
import SectionTabs from "@/components/personal/SectionTabs";
import { fetchPersonalStatus } from "@/lib/personal";
import { SECTION_TABS } from "@/skins/nav";

const TABS = SECTION_TABS.life.tabs;

export default async function LifeLayout({ children }: { children: React.ReactNode }) {
  let available = false;
  let failure: unknown = null;
  try {
    available = (await fetchPersonalStatus()).available;
  } catch (error) {
    failure = error;
  }
  return (
    <div data-ui="page" data-section="life" className="mx-auto max-w-6xl px-5 py-8">
      <h1 data-ui="section-title" className="font-display text-3xl font-semibold">Life</h1>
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
