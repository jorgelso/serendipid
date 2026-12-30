// The shell of the Catalogue: the room (its lights), the masthead with the
// index dividers, and the page. The parts that need the browser are in
// Chrome.tsx and lights.tsx.
import { cookies } from "next/headers";
import type { ShellProps } from "../types";
import { BENCH_COOKIE, parseBench } from "./bench";
import Chrome from "./Chrome";
import { Room } from "./lights";
import { loadMastLine } from "./register";

export default async function Shell({ children }: ShellProps) {
  const bench = parseBench((await cookies()).get(BENCH_COOKIE)?.value);
  return (
    <Room bench={bench}>
      {/* Not awaited: a page does not wait for the count in the masthead. */}
      <Chrome line={loadMastLine()}>{children}</Chrome>
    </Room>
  );
}
