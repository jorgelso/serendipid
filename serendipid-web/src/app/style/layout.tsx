import { LoadError, NotSetUp } from "@/components/personal/Notices";
import SectionTabs from "@/components/personal/SectionTabs";
import { fetchPersonalStatus } from "@/lib/personal";
import { SECTION_TABS } from "@/skins/nav";

const TABS = SECTION_TABS.style.tabs;

export default async function StyleLayout({ children }: { children: React.ReactNode }) {
  let available = false;
  let failure: unknown = null;
  try {
    available = (await fetchPersonalStatus()).available;
  } catch (error) {
    failure = error;
  }
  return (
    <div data-ui="page" data-section="style" className="mx-auto max-w-6xl px-5 py-8">
      <h1 data-ui="section-title" className="font-display text-3xl font-semibold">Style</h1>
      {failure ? (
        <div className="mt-6">
          <LoadError error={failure} />
        </div>
      ) : available ? (
        <>
          <SectionTabs label="Style" tabs={TABS} />
          {children}
        </>
      ) : (
        <NotSetUp />
      )}
    </div>
  );
}
