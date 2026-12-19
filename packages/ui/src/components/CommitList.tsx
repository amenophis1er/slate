import { GitCommitHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import type { ItemCommit, ProjectCommit } from "../api";
import { stamp } from "../time";
import styles from "./CommitList.module.css";

/**
 * One commit on one line: short sha, subject (ellipsized), then the date at the right edge.
 * `commit` null means the sha is in no repository of the workspace. A commit read from another
 * project's repository than `projectId` (the item's) names that project.
 */
export function CommitLine({
  sha,
  commit,
  projectId,
  label,
  tag,
}: {
  sha: string;
  commit: ProjectCommit | null;
  projectId: string;
  label?: string | null;
  tag?: ReactNode;
}) {
  if (!commit) {
    return (
      <>
        <code className={styles.sha}>{sha}</code>
        <span className={styles.missing}>not found</span>
      </>
    );
  }
  return (
    <>
      <code className={styles.sha}>{commit.shortSha}</code>
      <span className={styles.subject}>{commit.subject}</span>
      {label && <span className={styles.aside}>{label}</span>}
      {commit.projectId !== projectId && (
        <span className={styles.project} data-commit-project={commit.projectName}>
          {commit.projectName}
        </span>
      )}
      {tag}
      <span className={styles.date} data-commit-date="">
        {stamp(commit.date, false)}
      </span>
    </>
  );
}

interface Props {
  /** Undefined until loaded. */
  commits: ItemCommit[] | undefined;
  /** The item's project: commits from other repositories of the workspace show their project's name. */
  projectId: string;
  onAttach: (commit: ItemCommit) => void;
}

/** Commits whose message mentions the item id and that are not attached as refs yet; nothing when there are none. */
export function CommitList({ commits, projectId, onAttach }: Props) {
  if (!commits) return null;
  const discovered = commits.filter((c) => c.source === "discovered");
  if (discovered.length === 0) return null;
  return (
    <section className={styles.section} aria-label="Commits">
      <div className="st-item-heading">
        <h3>Commits</h3>
      </div>
      {discovered.map((c) => (
        <div key={c.sha} className={`st-link-line ${styles.row}`} data-commit={c.sha} title={`${c.author} · ${c.sha}${c.projectId === projectId ? "" : `\n${c.projectPath}`}`}>
          <span className={styles.line}>
            <GitCommitHorizontal aria-hidden="true" className={styles.icon} />
            <CommitLine sha={c.sha} commit={c} projectId={projectId} tag={<span className={styles.tag}>discovered</span>} />
          </span>
          <button type="button" className={styles.attach} onClick={() => onAttach(c)} aria-label={`Attach commit ${c.shortSha}`}>
            Attach
          </button>
        </div>
      ))}
    </section>
  );
}
