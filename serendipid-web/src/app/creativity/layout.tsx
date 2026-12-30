import CreativityTabs from "@/components/CreativityTabs";
import WishBar from "@/components/WishBar";
import { skinView } from "@/skins/server";

export default async function CreativityLayout({ children }: LayoutProps<"/creativity">) {
  // A web style may draw the bar of chosen posts its own way (src/skins).
  const Bar = (await skinView("WishBar")) ?? WishBar;
  return (
    <div data-ui="page" data-section="creativity" className="mx-auto max-w-6xl px-5 py-8">
      <h1 data-ui="section-title" className="font-display font-semibold text-3xl">Creativity</h1>
      <CreativityTabs />
      {children}
      <Bar />
    </div>
  );
}
