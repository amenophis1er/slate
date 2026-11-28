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
        <span className={`mono ${styles.sha}`}>{sha}</span>
        <span className={`caption ${styles.missing}`}>not found</span>
      </>
    );
  }
  return (
    <>
      <span className={`mono ${styles.sha}`}>{commit.shortSha}</span>
      <span className={styles.subject}>{commit.subject}</span>
      {label && <span className={`caption ${styles.aside}`}>{label}</span>}
      {commit.projectId !== projectId && (
        <span className={`mono-sm ${styles.project}`} data-commit-project={commit.projectName}>
          {commit.projectName}
        </span>
      )}
      {tag}
      <span className={`mono-sm ${styles.date}`} data-commit-date="">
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
  hasCommitRefs: boolean;
  onAttach: (commit: ItemCommit) => void;
}

/** Commits whose message mentions the item id and that are not attached as refs yet. */
export function CommitList({ commits, projectId, hasCommitRefs, onAttach }: Props) {
  if (!commits) return null;
  const discovered = commits.filter((c) => c.source === "discovered");
  if (discovered.length === 0 && hasCommitRefs) return null;
  return (
    <section className={styles.section} aria-label="Commits">
      <div className="label">Commits</div>
      {discovered.length === 0 ? (
        <p className="caption">No commits mention this item yet. Include its id in commit messages.</p>
      ) : (
        <div className={styles.list}>
          {discovered.map((c) => (
            <div key={c.sha} className={styles.row} data-commit={c.sha} title={`${c.author} · ${c.sha}${c.projectId === projectId ? "" : `\n${c.projectPath}`}`}>
              <span className={styles.line}>
                <GitCommitHorizontal size={14} strokeWidth={1.5} className={styles.icon} />
                <CommitLine sha={c.sha} commit={c} projectId={projectId} tag={<span className={`mono-sm ${styles.tag}`}>discovered</span>} />
              </span>
              <button type="button" className={styles.attach} onClick={() => onAttach(c)} aria-label={`Attach commit ${c.shortSha}`}>
                Attach
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
