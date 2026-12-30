import type { ShellProps } from "../types";
import { currentIssue } from "./current";
import Frame from "./Frame";
import { issueColours } from "./issue";

/** The running head and the sheet of contents around every page, and the one
 * colour of the issue for all of them. */
export default async function Shell({ children }: ShellProps) {
  const { issue } = await currentIssue();
  const { light, dark } = issueColours(issue.no);
  return (
    <>
      <style>{`[data-style="periodical"]{--per-issue-light:${light};--per-issue-dark:${dark}}`}</style>
      <Frame issue={issue}>{children}</Frame>
    </>
  );
}
