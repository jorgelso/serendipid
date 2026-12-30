import type { ReactNode } from "react";
import type { MediaJump } from "@/components/MediaViewer";
import type { LibraryData, LibraryQuery } from "@/lib/creative";
import type { PostNames } from "@/lib/postNames";
import type { ClientPost, CreativePost, CreativeProject, CreativeResearchList, CreativeStatus } from "@/types/domain";

/** A component a skin provides. It may be a server component. */
export type SkinComponent<Props> = (props: Props) => ReactNode | Promise<ReactNode>;

export interface ShellProps {
  children: ReactNode;
}

/** `/`: the first page of the feed. `feed` is null when it could not be loaded. */
export interface HomeViewProps {
  feed: { posts: ClientPost[]; total: number; fetchedAt: string | null } | null;
  errorMessage: string | null;
  pageSize: number;
}

/** `/post/[shortcode]` */
export interface PostViewProps {
  post: ClientPost;
  related: (ClientPost & { similarity: number })[];
}

/** `/creativity`: the Library. */
export interface LibraryViewProps {
  query: LibraryQuery;
  data: LibraryData;
  /** True when the address narrows the Library in any way. */
  filtered: boolean;
  /** Changes with the query. Key the list with it, so "Show more" starts over. */
  listKey: string;
}

/** `/creativity/[shortcode]`: a post's record. The same props `CreativeReel` takes. */
export interface RecordViewProps {
  post: ClientPost;
  creative: CreativePost;
  initialJump?: MediaJump;
  lookUsd: CreativeStatus["look_usd"];
  names: PostNames;
  research: CreativeResearchList | null;
}

/** `/creativity/projects/[id]` */
export interface ProjectViewProps {
  project: CreativeProject;
  names: PostNames;
  /** False when the project's board was deleted on the Boards page. */
  hasBoard: boolean;
  /** Null when the backend is too old for "Find out more". */
  research: CreativeResearchList | null;
}

export interface SkinViews {
  Home?: SkinComponent<HomeViewProps>;
  Post?: SkinComponent<PostViewProps>;
  Library?: SkinComponent<LibraryViewProps>;
  Record?: SkinComponent<RecordViewProps>;
  Project?: SkinComponent<ProjectViewProps>;
  /** The bar of posts chosen for an idea, on every page of Creativity. */
  WishBar?: SkinComponent<object>;
}

export interface SkinModule {
  /** Everything inside <body>: navigation, <main>, whatever surrounds them. */
  Shell: SkinComponent<ShellProps>;
  views?: SkinViews;
}
