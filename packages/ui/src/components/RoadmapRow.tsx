import { ArrowUp, Check, CheckCircle2, Circle, CircleDashed, CircleDot, Clock3, Lock, LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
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

const STAGE_ICONS = [CircleDashed, Circle, CircleDot, Clock3, CheckCircle2];

interface WorkRowProps {
  item: ItemSummary;
  /** The column's label, shown with the stage's icon when no action takes its place. */
  status: string;
  stage: 0 | 1 | 2 | 3 | 4;
  /** A blocker's key, when it is on this board. */
  keyOf: (id: string) => string | null;
  selected?: boolean;
  /** Show the item's commit count (the roadmap does; the overview's queues keep the room for their actions). */
  commits?: boolean;
  onOpen: (id: string) => void;
  /** Buttons in place of the stage (the overview's next actions). */
  children?: ReactNode;
}

/** A line of work on the Overview and Roadmap, as Strata's planning pages draw it: key, title, blocker, stage. */
export function WorkRow({ item, status, stage, keyOf, selected = false, commits: showCommits = false, onOpen, children }: WorkRowProps) {
  const Icon = STAGE_ICONS[stage]!;
  const commits = useCommitSummary(item.id);
  const blocker = stage !== 4 && item.blocked ? item.blockedBy[0] : undefined;
  return (
    <div role="listitem" className={`st-work-row st-work-stage-${stage} ${styles.work}`} aria-current={selected || undefined} data-item-id={item.id}>
      <button type="button" className="st-work-title" onClick={() => onOpen(item.id)}>
        {item.key && <code>{item.key}</code>}
        <strong>{item.title}</strong>
        {item.priority === 3 && <ArrowUp className="st-high-priority" aria-label="High priority" />}
      </button>
      {blocker ? (
        <button type="button" className="st-blocker" title={`Blocked by ${blocker.title}`} onClick={() => onOpen(blocker.id)}>
          <LockKeyhole aria-hidden="true" />
          {keyOf(blocker.id) ?? "Blocked"}
        </button>
      ) : (
        stage !== 4 && item.blocked && <LockKeyhole className={styles.lock} aria-label="Blocked" />
      )}
      {showCommits && commits && <CommitMark summary={commits} />}
      {children ?? (
        <span className="st-stage">
          <Icon aria-hidden="true" />
          {status}
        </span>
      )}
    </div>
  );
}
