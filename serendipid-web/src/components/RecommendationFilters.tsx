"use client";

import { useRouter } from "next/navigation";
import type { RecommendationTab } from "@/types/domain";
import { SegmentedControl } from "./EloquenceFilters";

export default function RecommendationFilters({
  kind,
  counts,
}: {
  kind?: RecommendationTab;
  counts: Record<RecommendationTab, number>;
}) {
  const router = useRouter();
  const all = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return (
    <SegmentedControl<RecommendationTab | "">
      label="Kind of recommendation"
      tabs={[
        { value: "", label: `All ${all}` },
        { value: "movie", label: `Movies ${counts.movie}` },
        { value: "show", label: `Shows ${counts.show}` },
        { value: "anime", label: `Anime ${counts.anime}` },
        { value: "video", label: `Videos ${counts.video}` },
        { value: "substack", label: `Substacks ${counts.substack}` },
        { value: "book", label: `Books ${counts.book}` },
        { value: "other", label: `Other ${counts.other}` },
      ]}
      value={kind ?? ""}
      onChange={(next) => router.push(`/creativity/recommendations${next ? `?kind=${next}` : ""}`)}
    />
  );
}
