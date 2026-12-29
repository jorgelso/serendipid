import type { ManualOverview } from "@/types/domain";

export function shortcodesIn({ ideas, pairs, groups }: Pick<ManualOverview, "ideas" | "pairs" | "groups">) {
  return [
    ...ideas.flatMap((idea) => [idea.start, ...idea.lines.map((line) => line.from)]),
    ...pairs.flatMap((pair) => [pair.start, pair.other]),
    ...groups.flatMap((group) => group.posts.map((post) => post.shortcode)),
  ];
}
