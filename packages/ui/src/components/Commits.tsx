import { GitCommitHorizontal } from "lucide-react";
import { createContext, useContext } from "react";
import type { ItemCommitSummary } from "../api";
import { since } from "../home";
import styles from "./Commits.module.css";

/** The current project's commit index by item id (see useProjectCommits); empty until it loads. */
export const CommitIndex = createContext<Record<string, ItemCommitSummary>>({});

export const useCommitSummary = (itemId: string): ItemCommitSummary | undefined => useContext(CommitIndex)[itemId];

/** "3" beside a commit glyph, for cards and rows: how many commits relate to the item, the newest on hover. */
export function CommitMark({ summary }: { summary: ItemCommitSummary | undefined }) {
  if (!summary) return null;
  const label = `${summary.count} ${summary.count === 1 ? "commit" : "commits"}, latest ${summary.last.shortSha} ${since(summary.last.date)}`;
  return (
    <span className={styles.mark} title={label} aria-label={label}>
      <GitCommitHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
      {summary.count}
    </span>
  );
}
