import CreativityTabs from "@/components/CreativityTabs";
import WishBar from "@/components/WishBar";

export default function CreativityLayout({ children }: LayoutProps<"/creativity">) {
  return (
    <div className="mx-auto max-w-6xl px-5 py-8">
      <h1 className="font-display font-semibold text-3xl">Creativity</h1>
      <CreativityTabs />
      {children}
      <WishBar />
    </div>
  );
}
