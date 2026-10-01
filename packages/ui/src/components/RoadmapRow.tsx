import { Check, Lock } from "lucide-react";
import type { ItemSummary } from "../api";
import styles from "./RoadmapRow.module.css";

interface Props {
  item: ItemSummary;
  status: string;
  done: boolean;
  project?: string;
  selected?: boolean;
  onOpen: () => void;
}

/** A compact 32px line for an item in the Roadmap and Workspace views. */
export function RoadmapRow({ item, status, done, project, selected = false, onOpen }: Props) {
  return (
    <button type="button" className={`${styles.row} ${done ? styles.done : ""}`} aria-current={selected} title={item.title} onClick={onOpen}>
      {done ? (
        <Check size={14} strokeWidth={1.5} className={styles.ok} aria-label="Done" />
      ) : item.blocked ? (
        <Lock size={14} strokeWidth={1.5} className={styles.lock} aria-label="Blocked" />
      ) : (
        <span className={styles.icon} />
      )}
      {project !== undefined && <span className={`mono ${styles.project}`}>{project}</span>}
      <span className={styles.title}>{item.title}</span>
      {item.priority === 3 && <span className="pri pri-high">▲</span>}
      {item.milestone && project !== undefined && <span className={`mono ${styles.milestone}`}>{item.milestone}</span>}
      <span className={styles.status}>{status}</span>
    </button>
  );
}
