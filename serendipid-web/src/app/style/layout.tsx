import { LoadError, NotSetUp } from "@/components/personal/Notices";
import SectionTabs from "@/components/personal/SectionTabs";
import { fetchPersonalStatus } from "@/lib/personal";

const TABS = [
  { href: "/style", label: "Profile" },
  { href: "/style/outfits", label: "Outfits" },
  { href: "/style/references", label: "References" },
  { href: "/style/uploads", label: "My pictures" },
  { href: "/style/plan", label: "Wardrobe plan" },
  { href: "/style/questions", label: "Questions" },
];

export default async function StyleLayout({ children }: { children: React.ReactNode }) {
  let available = false;
  let failure: unknown = null;
  try {
    available = (await fetchPersonalStatus()).available;
  } catch (error) {
    failure = error;
  }
  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <h1 className="font-display text-3xl font-semibold">Style</h1>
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
