import { Check, Lock } from "lucide-react";
import type { ItemSummary, StatusKind } from "../api";
import { CommitMark, useCommitSummary } from "./Commits";
import { KindDot } from "./Progress";
import styles from "./RoadmapRow.module.css";

interface Props {
  item: ItemSummary;
  status: string;
  kind: StatusKind;
  project?: string;
  selected?: boolean;
  onOpen: () => void;
}

/** A line for an item in the Roadmap and Workspace views: title, then its column with the kind's colour. */
export function RoadmapRow({ item, status, kind, project, selected = false, onOpen }: Props) {
  const done = kind === "done";
  const commits = useCommitSummary(item.id);
  return (
    <button type="button" className={`${styles.row} ${done ? styles.done : ""}`} aria-current={selected} title={item.title} onClick={onOpen}>
      {done ? (
        <Check size={16} strokeWidth={2.5} className={styles.ok} aria-label="Done" />
      ) : item.blocked ? (
        <Lock size={16} strokeWidth={2} className={styles.lock} aria-label="Blocked" />
      ) : (
        <span className={styles.icon} />
      )}
      {project !== undefined && <span className={`mono ${styles.project}`}>{project}</span>}
      {item.key && <span className={`mono-sm ${styles.key}`}>{item.key}</span>}
      <span className={styles.title}>{item.title}</span>
      {item.priority === 3 && <span className="pri pri-high">▲</span>}
      {item.milestone && project !== undefined && <span className={`mono ${styles.milestone}`}>{item.milestone}</span>}
      {commits && (
        <span className={styles.commits}>
          <CommitMark summary={commits} />
        </span>
      )}
      <span className={styles.status}>
        <KindDot kind={kind} />
        <span className={styles.statusLabel}>{status}</span>
      </span>
    </button>
  );
}
