import { Flag } from "lucide-react";
import type { StatusKind } from "../api";
import type { KindCounts } from "../overview";
import styles from "./Progress.module.css";

/** Words for each status kind where a column's own label isn't in play (legends, totals). */
export const KIND_WORDS: Record<StatusKind, string> = { done: "Done", active: "Doing now", review: "Ready to check", backlog: "Not started" };
const ORDER: StatusKind[] = ["done", "active", "review", "backlog"];

/** A bar split by status kind: done, doing, ready to check, then not started. */
export function ProgressBar({ counts, total, thick = false }: { counts: KindCounts; total: number; thick?: boolean }) {
  const label = ORDER.filter((k) => counts[k] > 0)
    .map((k) => `${counts[k]} ${KIND_WORDS[k].toLowerCase()}`)
    .join(", ");
  return (
    <span className={`${styles.bar} ${thick ? styles.thick : ""}`} role="img" aria-label={label || "No items"}>
      {total > 0 && ORDER.map((k) => counts[k] > 0 && <span key={k} className={styles[k]} style={{ flexGrow: counts[k] }} />)}
    </span>
  );
}

export function KindDot({ kind }: { kind: StatusKind }) {
  return <span className={`${styles.dot} ${styles[kind]}`} aria-hidden="true" />;
}

export function Legend() {
  return (
    <ul className={styles.legend} aria-label="Legend">
      {ORDER.map((k) => (
        <li key={k}>
          <span className={`${styles.swatch} ${styles[k]}`} aria-hidden="true" />
          {KIND_WORDS[k]}
        </li>
      ))}
    </ul>
  );
}

/** A milestone, flagged and outlined so it never reads as a status. */
export function MilestoneChip({ name }: { name: string | null }) {
  return (
    <span className={`${styles.milestone} ${name ? "" : styles.none}`} title={name ? `Milestone: ${name}` : "No milestone"}>
      <Flag size={12} strokeWidth={2} aria-hidden="true" />
      <span className={styles.milestoneName}>{name ?? "No milestone"}</span>
    </span>
  );
}
