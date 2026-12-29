import ShelfView from "@/components/ShelfView";

// The shelf comes from the backend on every request.
export const dynamic = "force-dynamic";

export default function StylePage() {
  return <ShelfView shelf="style" />;
}
