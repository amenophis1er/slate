import { Check, CircleDashed, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, X } from "lucide-react";
import { createContext, useContext } from "react";
import type { PrStatus } from "../api";
import styles from "./PullRequests.module.css";

/** The status of the current project's pull requests by item id (see useProjectPrs); an item with none known is absent. */
export const PrIndex = createContext<Record<string, PrStatus[]>>({});

export const useItemPullRequests = (itemId: string): PrStatus[] | undefined => useContext(PrIndex)[itemId];

/** A state's glyph and word; the glyph stands for the ref's type in the drawer. */
export const PR_STATES = {
  open: { Icon: GitPullRequest, name: "Open" },
  draft: { Icon: GitPullRequestDraft, name: "Draft" },
  merged: { Icon: GitMerge, name: "Merged" },
  closed: { Icon: GitPullRequestClosed, name: "Closed" },
};
const CHECKS = { passing: Check, failing: X, running: CircleDashed };

function describe(pr: PrStatus): string {
  return `Pull request #${pr.number} ${pr.state}${pr.checks ? `, checks ${pr.checks}` : ""}`;
}

/** What needs a look first: an open one before a finished one, and among the open ones the worst checks. */
function urgency(pr: PrStatus): number {
  if (pr.state === "merged") return 3;
  if (pr.state === "closed") return 4;
  return pr.checks === "failing" ? 0 : pr.checks === "running" ? 1 : 2;
}

/** For cards and rows: the state's glyph and the checks' one, spelled out on hover. Of several, the one to look at, and how many more. */
export function PrMark({ prs }: { prs: PrStatus[] | undefined }) {
  if (!prs?.length) return null;
  const pr = [...prs].sort((a, b) => urgency(a) - urgency(b))[0]!;
  const { Icon } = PR_STATES[pr.state];
  const Checks = pr.checks && CHECKS[pr.checks];
  const label = prs.map(describe).join("; ");
  return (
    <span className={styles.mark} role="img" title={label} aria-label={label} data-pr-state={pr.state} data-pr-checks={pr.checks ?? undefined}>
      <Icon aria-hidden="true" />
      {Checks && <Checks aria-hidden="true" className={styles.checks} />}
      {prs.length > 1 && `+${prs.length - 1}`}
    </span>
  );
}

/** For a pr ref's line in the drawer: the same in words, beside the state's glyph. */
export function PrState({ pr }: { pr: PrStatus }) {
  const { name } = PR_STATES[pr.state];
  const Checks = pr.checks && CHECKS[pr.checks];
  return (
    <span className={styles.state} data-pr-state={pr.state} data-pr-checks={pr.checks ?? undefined}>
      <span>{name}</span>
      {Checks && (
        <span className={styles.checks}>
          <Checks aria-hidden="true" />
          Checks {pr.checks}
        </span>
      )}
    </span>
  );
}
