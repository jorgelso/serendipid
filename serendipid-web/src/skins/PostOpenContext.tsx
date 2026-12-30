"use client";

import { createContext, useContext } from "react";

/** Where a post opens from a list: in a dialog over the list, or on its own page. */
export type PostOpening = "modal" | "page";

const PostOpenContext = createContext<PostOpening>("modal");

/** For the Shell of a style that opens posts on their page. Without it they open in the dialog. */
export function PostOpenProvider({ value, children }: { value: PostOpening; children: React.ReactNode }) {
  return <PostOpenContext.Provider value={value}>{children}</PostOpenContext.Provider>;
}

export function usePostOpening(): PostOpening {
  return useContext(PostOpenContext);
}
