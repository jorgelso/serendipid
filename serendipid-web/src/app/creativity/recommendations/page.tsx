import ShelfView from "@/components/ShelfView";
import { parseTab } from "@/lib/shelves";

export default async function RecommendationsPage(props: PageProps<"/creativity/recommendations">) {
  const { kind } = await props.searchParams;
  return <ShelfView shelf="recommendation" kind={parseTab(kind)} />;
}
