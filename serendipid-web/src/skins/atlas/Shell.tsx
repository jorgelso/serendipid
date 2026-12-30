import type { ShellProps } from "../types";
import { PostOpenProvider } from "../PostOpenContext";
import Frame from "./Frame";
import { loadCounts } from "./server/counts";

export default function Shell({ children }: ShellProps) {
  // Not awaited: the page does not wait for the numbers of a closed plate.
  return (
    <PostOpenProvider value="page">
      <Frame counts={loadCounts()}>{children}</Frame>
    </PostOpenProvider>
  );
}
