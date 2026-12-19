import { Flag } from "lucide-react";
import type { ReactNode } from "react";
import type { StatusKind } from "../api";
import { type KindCounts, type MilestoneSummary, PLAN_LABELS, type ProjectSummary, itemsLeft, percent, planCounts } from "../overview";
import { OverviewPanel, ProgressSummary } from "../vendor/strata";
import styles from "./Progress.module.css";

/** Words for each status kind where a column's own label isn't in play (legends, totals). */
export const KIND_WORDS: Record<StatusKind, string> = {
  done: "Done",
  active: "Doing now",
  review: "Ready to check",
  backlog: "Not started",
};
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

/** A milestone, flagged and outlined so it never reads as a status. */
export function MilestoneChip({ name }: { name: string | null }) {
  return (
    <span className={`${styles.milestone} ${name ? "" : styles.none}`} title={name ? `Milestone: ${name}` : "No milestone"}>
      <Flag size={12} strokeWidth={2} aria-hidden="true" />
      <span className={styles.milestoneName}>{name ?? "No milestone"}</span>
    </span>
  );
}

/** Strata's progress track for a set of kind counts, in done, in motion, ready to check, not started order. */
export function PlanBar({ counts }: { counts: KindCounts }) {
  return <ProgressSummary labels={PLAN_LABELS} counts={planCounts(counts)} />;
}

/**
 * The planning pages' right column: project progress with the blocked count, then the milestones in the project's
 * order with the current one marked. `children` follows (the roadmap's "closest to the finish").
 */
export function PlanContext({
  summary: s,
  onBlocked,
  onMilestone,
  children,
}: {
  summary: ProjectSummary;
  onBlocked: () => void;
  onMilestone: (milestone: MilestoneSummary) => void;
  children?: ReactNode;
}) {
  return (
    <div className="st-context">
      <OverviewPanel labels={PLAN_LABELS} counts={planCounts(s.counts)} percent={percent(s.counts.done, s.total)} blocked={s.blocked} onBlocked={onBlocked} />
      {s.milestones.length > 0 && (
        <div className="st-plan-links">
          <h3>Milestones</h3>
          {s.milestones.map((m) => (
            <button key={m.name ?? ""} type="button" aria-current={m === s.current ? "step" : undefined} onClick={() => onMilestone(m)}>
              <span>
                {m.name ?? "No milestone"}
                {m === s.current && <em>Current</em>}
              </span>
              <code>
                {m.counts.done}/{m.total}
              </code>
              <PlanBar counts={m.counts} />
            </button>
          ))}
        </div>
      )}
      {children}
    </div>
  );
}

/** The planning pages' title row (with its one action) and the line under it: project, done so far, the current milestone. */
export function PlanHead({ title, project, summary: s, action }: { title: string; project: string; summary: ProjectSummary; action?: ReactNode }) {
  return (
    <>
      <div className="st-plan-top">
        <h1>{title}</h1>
        {action}
      </div>
      <p className="st-lead">
        {project} · {s.counts.done} of {s.total} done
        {s.current && (
          <>
            {" "}
            · <strong>{s.current.name}</strong> has {itemsLeft(s.current.open.length)}
          </>
        )}
      </p>
    </>
  );
}
