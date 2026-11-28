import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Board, BoardColumn, ItemSummary } from "../api";
import { roadmap } from "../board";
import { type MilestoneSummary, percent, summarize } from "../overview";
import { KIND_WORDS, ProgressBar } from "./Progress";
import styles from "./Roadmap.module.css";
import { RoadmapRow } from "./RoadmapRow";

interface Props {
  board: Board;
  selectedId: string | null;
  /** A milestone picked on a ribbon: scrolled to and unfolded. */
  target?: { name: string | null; at: number } | null;
  onOpen: (id: string) => void;
}

type Row = { item: ItemSummary; column: BoardColumn };

/** Milestones as a vertical path in the project's order; finished work folds away. */
export function Roadmap({ board, selectedId, target, onOpen }: Props) {
  const s = summarize(board);
  const rows = new Map(roadmap(board, board.project.milestones).map((section) => [section.milestone, section.rows]));
  const [unfolded, setUnfolded] = useState<Set<string | null>>(new Set());
  const root = useRef<HTMLDivElement>(null);
  const toggle = (name: string | null) =>
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  useEffect(() => {
    if (!target) return;
    const index = s.milestones.findIndex((m) => m.name === target.name);
    const finished = s.milestones[index]?.open.length === 0;
    if (finished) setUnfolded((prev) => new Set(prev).add(target.name));
    root.current?.querySelector(`[data-milestone-index="${index}"]`)?.scrollIntoView({ block: "start" });
    // Only a new target scrolls; later board updates leave the scroll position alone.
  }, [target?.at]);

  if (s.total === 0) return <p className="caption">No items. Press n on the board.</p>;
  const closest = [...s.milestones].filter((m) => m.name !== null && m.open.length > 0).sort((a, b) => a.open.length - b.open.length)[0];
  const waiting = [...s.milestones].filter((m) => m.counts.review > 0).sort((a, b) => b.counts.review - a.counts.review)[0];

  return (
    <div ref={root} className={styles.layout}>
      <div className={styles.main}>
        <header className={styles.intro}>
          <h1 className={styles.title}>{board.project.name} roadmap</h1>
          <p className={styles.lede}>Milestones in the order you set. Finished ones fold away so what's left stays in front of you.</p>
        </header>
        <ol className={styles.path}>
          {s.milestones.map((m, index) => (
            <Milestone
              key={m.name ?? ""}
              index={index}
              milestone={m}
              here={m === s.current}
              rows={rows.get(m.name) ?? []}
              unfolded={unfolded.has(m.name)}
              onToggle={() => toggle(m.name)}
              selectedId={selectedId}
              onOpen={onOpen}
            />
          ))}
        </ol>
      </div>

      <aside className={styles.aside} aria-label="Progress">
        <section className={styles.panel} aria-label="Overall">
          <p className={styles.panelLabel}>Overall</p>
          <p className={styles.big}>
            <strong>{percent(s.counts.done, s.total)}%</strong>
            <span>
              {s.counts.done} of {s.total} done
            </span>
          </p>
          <ProgressBar counts={s.counts} total={s.total} thick />
          <dl className={styles.tally}>
            {(["done", "active", "review", "backlog"] as const).map((k) => (
              <div key={k}>
                <dt>
                  <span className={`${styles.swatch} ${styles[k]}`} aria-hidden="true" />
                  {KIND_WORDS[k]}
                </dt>
                <dd>{s.counts[k]}</dd>
              </div>
            ))}
          </dl>
        </section>
        {closest && (
          <section className={styles.hint} aria-label="Closest to the finish">
            <p className={styles.hintTitle}>Closest to the finish</p>
            <p>
              {closest.name} needs {closest.open.length === 1 ? "one item" : `${closest.open.length} items`}.
              {waiting && ` ${waitingLine(waiting)}`}
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}

function waitingLine(m: MilestoneSummary): string {
  const n = m.counts.review === 1 ? "One item" : `${m.counts.review} items`;
  return m.name === null ? `${n} without a milestone ${m.counts.review === 1 ? "is" : "are"} waiting for you to check.` : `${n} in ${m.name} ${m.counts.review === 1 ? "is" : "are"} waiting for you to check.`;
}

interface MilestoneProps {
  index: number;
  milestone: MilestoneSummary;
  here: boolean;
  rows: Row[];
  unfolded: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onOpen: (id: string) => void;
}

function Milestone({ index, milestone: m, here, rows, unfolded, onToggle, selectedId, onOpen }: MilestoneProps) {
  const finished = m.total > 0 && m.open.length === 0;
  const open = rows.filter((r) => r.column.kind !== "done");
  const done = rows.filter((r) => r.column.kind === "done");
  const list = (items: Row[]) => (
    <div className={styles.rows}>
      {items.map(({ item, column }) => (
        <RoadmapRow
          key={item.id}
          item={item}
          status={column.label}
          kind={column.kind}
          selected={item.id === selectedId}
          onOpen={() => onOpen(item.id)}
        />
      ))}
    </div>
  );
  return (
    <li className={styles.step} data-milestone-index={index} aria-current={here ? "step" : undefined}>
      <span className={`${styles.node} ${finished ? styles.nodeDone : here ? styles.nodeHere : ""}`} aria-hidden="true">
        {finished && <Check size={14} strokeWidth={3} />}
      </span>
      <div className={styles.content}>
        <h2 className={styles.heading}>
          <span className={styles.name}>{m.name ?? "No milestone"}</span>
          {here && <span className={styles.here}>You are here</span>}
          <span className={styles.meta}>
            {m.total === 0 ? "No items" : finished ? `All ${m.total} done` : `${m.counts.done} of ${m.total} done, ${m.open.length} left`}
          </span>
        </h2>
        {m.total > 0 && (
          <div className={styles.bar}>
            <ProgressBar counts={m.counts} total={m.total} />
          </div>
        )}
        {open.length > 0 && list(open)}
        {done.length > 0 && (
          <>
            <button type="button" className={styles.fold} aria-expanded={unfolded} onClick={onToggle}>
              {unfolded ? <ChevronDown size={16} strokeWidth={2} /> : <ChevronRight size={16} strokeWidth={2} />}
              {unfolded ? "Hide" : "Show"} {finished ? `the ${done.length} done items` : `${done.length} done`}
            </button>
            {unfolded && list(done)}
          </>
        )}
      </div>
    </li>
  );
}
