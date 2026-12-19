import { ArrowRight, Check, ChevronDown, ChevronRight, Columns3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Board, BoardColumn, ItemSummary } from "../api";
import { roadmap } from "../board";
import { type MilestoneSummary, itemIndex, itemsLeft, stageOf, summarize } from "../overview";
import { Button, PageSurface, RoadmapRow as Step } from "../vendor/strata";
import { PlanBar, PlanContext, PlanHead } from "./Progress";
import styles from "./Roadmap.module.css";
import { WorkRow } from "./RoadmapRow";

interface Props {
  board: Board;
  selectedId: string | null;
  /** A milestone picked elsewhere (the overview, the sidebar): unfolded and scrolled to. */
  target?: { name: string | null; at: number } | null;
  onOpen: (id: string) => void;
  /**
   * The board, filtered to a milestone (null: the items with none; undefined: every item). Each milestone's board
   * button and the "Open board" action use it; without it they are not shown.
   */
  onBoard?: (milestone?: string | null) => void;
  /** The progress panel's blocked line. Without it, the first blocked item comes into view. */
  onBlocked?: () => void;
}

type Row = { item: ItemSummary; column: BoardColumn };
const toggled = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

/** Milestones as a path in the project's order, the first unfinished one current; finished work folds away. */
export function Roadmap({ board, selectedId, target, onOpen, onBoard, onBlocked }: Props) {
  const s = summarize(board);
  const rows = new Map(roadmap(board, board.project.milestones).map((section) => [section.milestone, section.rows]));
  const index = itemIndex(board);
  const keyOf = (id: string) => index.get(id)?.item.key ?? null;
  /** Milestones whose items are hidden. */
  const [folded, setFolded] = useState<Set<string | null>>(new Set());
  /** Milestones whose done items are shown. */
  const [expanded, setExpanded] = useState<Set<string | null>>(new Set());
  const root = useRef<HTMLDivElement>(null);

  const jump = (name: string | null, then?: string) => {
    const i = s.milestones.findIndex((m) => m.name === name);
    if (i < 0) return;
    setFolded((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
    if (s.milestones[i]!.open.length === 0) setExpanded((prev) => new Set(prev).add(name));
    requestAnimationFrame(() => {
      const el = then ? root.current?.querySelector(`[data-item-id="${then}"]`) : document.getElementById(`roadmap-milestone-${i}`);
      el?.scrollIntoView({ block: then ? "center" : "start" });
    });
  };

  useEffect(() => {
    if (target) jump(target.name);
    // Only a new target scrolls; later board updates leave the scroll position alone.
  }, [target?.at]);

  const firstBlocked = s.milestones.flatMap((m) => m.open.filter((i) => i.blocked).map((i) => [m.name, i.id] as const))[0];
  const showBlocked = onBlocked ?? (() => firstBlocked && jump(firstBlocked[0], firstBlocked[1]));
  const closest = s.milestones.filter((m) => m.name !== null && m.open.length > 0).sort((a, b) => a.open.length - b.open.length)[0];
  const row = ({ item, column }: Row) => (
    <WorkRow key={item.id} item={item} status={column.label} stage={stageOf(board, column)} keyOf={keyOf} selected={item.id === selectedId} commits onOpen={onOpen} />
  );

  return (
    <PageSurface kind="planning">
      <div ref={root} className={onBoard ? undefined : styles.noBoard}>
        <PlanHead
          title="Roadmap"
          project={board.project.name}
          summary={s}
          action={
            onBoard && (
              <Button onClick={() => onBoard()}>
                <Columns3 aria-hidden="true" />
                Open board
                <ArrowRight aria-hidden="true" />
              </Button>
            )
          }
        />
        <div className="st-plan-grid">
          <div className="st-planning-work">
            {s.total === 0 && <p className={styles.empty}>No items yet. Press n on the board to add one.</p>}
            {s.milestones.map((m, i) => (
              <Milestone
                key={m.name ?? ""}
                index={i}
                milestone={m}
                current={m === s.current}
                rows={rows.get(m.name) ?? []}
                closed={folded.has(m.name)}
                showDone={expanded.has(m.name)}
                onFold={() => setFolded((prev) => toggled(prev, m.name))}
                onShowDone={() => setExpanded((prev) => toggled(prev, m.name))}
                onBoard={() => onBoard?.(m.name)}
                row={row}
              />
            ))}
          </div>
          <PlanContext summary={s} onBlocked={showBlocked} onMilestone={(m) => jump(m.name)}>
            {closest && (
              <button type="button" className="st-hint" onClick={() => jump(closest.name)}>
                Closest to the finish
                <ChevronRight aria-hidden="true" />
                <strong>
                  {closest.name} · {itemsLeft(closest.open.length)}
                </strong>
              </button>
            )}
          </PlanContext>
        </div>
      </div>
    </PageSurface>
  );
}

interface MilestoneProps {
  index: number;
  milestone: MilestoneSummary;
  current: boolean;
  rows: Row[];
  closed: boolean;
  showDone: boolean;
  onFold: () => void;
  onShowDone: () => void;
  onBoard: () => void;
  row: (r: Row) => React.ReactNode;
}

function Milestone({ index, milestone: m, current, rows, closed, showDone, onFold, onShowDone, onBoard, row }: MilestoneProps) {
  const finished = m.total > 0 && m.open.length === 0;
  const open = rows.filter((r) => r.column.kind !== "done");
  const done = rows.filter((r) => r.column.kind === "done");
  return (
    <Step
      id={`roadmap-milestone-${index}`}
      label={m.name ?? "No milestone"}
      current={current}
      marker={finished ? <Check aria-label="Finished" /> : m.name === null ? "–" : index + 1}
      done={m.counts.done}
      total={m.total}
      closed={closed}
      toggle={onFold}
      open={onBoard}
    >
      <PlanBar counts={m.counts} />
      {!closed && (
        <>
          {open.length > 0 && <div role="list">{open.map(row)}</div>}
          {done.length > 0 && (
            <button type="button" className="st-more" aria-expanded={showDone} onClick={onShowDone}>
              {showDone ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
              {showDone ? "Hide" : "Show"} {done.length} completed
            </button>
          )}
          {showDone && <div role="list">{done.map(row)}</div>}
        </>
      )}
    </Step>
  );
}
