import { ArrowRight, Check, ChevronDown, ChevronRight, CornerUpLeft, GitCommitHorizontal, Map as MapIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { Board, BoardColumn, ItemSummary } from "../api";
import { since } from "../home";
import { type MilestoneSummary, firstColumn, itemIndex, itemsOfKind, stageOf, summarize } from "../overview";
import { useMoveItem, useProjectCommits } from "../queries";
import { Button, PageSurface } from "../vendor/strata";
import styles from "./Overview.module.css";
import { PlanContext, PlanHead } from "./Progress";
import { WorkRow } from "./RoadmapRow";
import { Waiting } from "./Waiting";

interface Props {
  board: Board;
  onOpen: (id: string) => void;
  /** A milestone picked here: the roadmap, scrolled to it. */
  onMilestone: (name: string | null) => void;
  /** The project's own messages. */
  onMessages: () => void;
  /** The progress panel's blocked line. Without it, the "Blocked items" list here unfolds and comes into view. */
  onBlocked?: () => void;
}

type Row = { item: ItemSummary; column: BoardColumn };

/** Where the project stands, what is waiting on you, what is moving and what comes next. */
export function Overview({ board, onOpen, onMilestone, onMessages, onBlocked }: Props) {
  const move = useMoveItem();
  const [showLocks, setShowLocks] = useState(false);
  const locks = useRef<HTMLElement>(null);
  const s = summarize(board);
  const projectId = board.project.id;
  const index = itemIndex(board);
  const keyOf = (id: string) => index.get(id)?.item.key ?? null;
  const doneColumn = firstColumn(board, "done");
  const reviewColumn = firstColumn(board, "review");
  const backColumn = firstColumn(board, "active") ?? firstColumn(board, "backlog");
  const checking = itemsOfKind(board, "review");
  const doing = itemsOfKind(board, "active");
  const blocked = board.columns.flatMap((column) => (column.kind === "done" ? [] : column.items.filter((i) => i.blocked).map((item) => ({ item, column }))));
  // With no named milestone left open, what's next is the open work without one.
  const upNext = s.current ?? s.milestones.find((m) => m.name === null && m.open.length > 0) ?? null;
  const moveTo = (item: ItemSummary, column: BoardColumn) =>
    move.mutate({
      id: item.id,
      projectId,
      status: column.key,
      position: "top",
    });
  const row = ({ item, column }: Row, actions?: React.ReactNode) => (
    <WorkRow key={item.id} item={item} status={column.label} stage={stageOf(board, column)} keyOf={keyOf} onOpen={onOpen}>
      {actions}
    </WorkRow>
  );
  const showBlocked =
    onBlocked ??
    (() => {
      setShowLocks(true);
      requestAnimationFrame(() => locks.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    });

  return (
    <PageSurface kind="planning">
      <PlanHead
        title="Overview"
        project={board.project.name}
        summary={s}
        action={
          <Button onClick={() => onMilestone(s.current?.name ?? null)}>
            <MapIcon aria-hidden="true" />
            Roadmap
            <ArrowRight aria-hidden="true" />
          </Button>
        }
      />
      <div className="st-plan-grid">
        <div className="st-planning-work">
          <Waiting projectId={projectId} onItem={(_, id) => onOpen(id)} onMessages={onMessages} />
          {s.total === 0 ? (
            <p className={styles.empty}>No items yet. Press n on the board to add one.</p>
          ) : (
            <>
              <Queue id="check-h" title="Ready to check" count={checking.length} empty="Nothing waiting for review.">
                {checking.map((r) =>
                  row(
                    r,
                    (backColumn || doneColumn) && (
                      <div className="st-decide">
                        {backColumn && (
                          <Button title={`Send back to ${backColumn.label}`} onClick={() => moveTo(r.item, backColumn)}>
                            <CornerUpLeft aria-hidden="true" />
                            Send back
                          </Button>
                        )}
                        {doneColumn && (
                          <Button tone="primary" title={`Move to ${doneColumn.label}`} onClick={() => moveTo(r.item, doneColumn)}>
                            <Check aria-hidden="true" />
                            Mark done
                          </Button>
                        )}
                      </div>
                    ),
                  ),
                )}
              </Queue>
              <Queue id="doing-h" title="In motion" count={doing.length} empty="No work in progress.">
                {doing.map((r) =>
                  row(
                    r,
                    reviewColumn && (
                      <Button title={`Move to ${reviewColumn.label}`} onClick={() => moveTo(r.item, reviewColumn)}>
                        Ready to check
                        <ArrowRight aria-hidden="true" />
                      </Button>
                    ),
                  ),
                )}
              </Queue>
              {upNext && <UpNext key={upNext.name ?? ""} milestone={upNext} index={index} row={row} />}
              {blocked.length > 0 && (
                <section ref={locks} className={`st-queue ${styles.anchor}`} aria-label="Blocked items">
                  <button type="button" className="st-disclosure" aria-expanded={showLocks} onClick={() => setShowLocks(!showLocks)}>
                    {showLocks ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    Blocked items <code>{blocked.length}</code>
                  </button>
                  {showLocks && <div role="list">{blocked.map((r) => row(r))}</div>}
                </section>
              )}
              <RecentCommits projectId={projectId} keyOf={keyOf} titleOf={(id) => index.get(id)?.item.title} onOpen={onOpen} />
            </>
          )}
        </div>
        <PlanContext summary={s} onBlocked={showBlocked} onMilestone={(m) => onMilestone(m.name)} />
      </div>
    </PageSurface>
  );
}

function Queue({ id, title, count, empty, children }: { id: string; title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section className="st-queue" aria-labelledby={id}>
      <h3 id={id}>
        {title}
        <code>{count}</code>
      </h3>
      {count > 0 ? <div role="list">{children}</div> : <p>{empty}</p>}
    </section>
  );
}

/** What is left in the current milestone and not already moving or waiting on you: unblocked first, then board order. */
function UpNext({ milestone, index, row }: { milestone: MilestoneSummary; index: Map<string, Row>; row: (r: Row) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  const next = milestone.open
    .map((item) => index.get(item.id))
    .filter((r): r is Row => r?.column.kind === "backlog")
    .sort((a, b) => Number(a.item.blocked) - Number(b.item.blocked));
  return (
    <Queue id="next-h" title={milestone.name ? `Up next in ${milestone.name}` : "Up next"} count={next.length} empty="All remaining items are underway.">
      {next.slice(0, all ? undefined : 5).map((r) => row(r))}
      {next.length > 5 && (
        <button type="button" className="st-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${next.length - 5} more`}
          {all ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        </button>
      )}
    </Queue>
  );
}

/** The project's newest commits that mention or are attached to its items, each naming its items. */
function RecentCommits({
  projectId,
  keyOf,
  titleOf,
  onOpen,
}: {
  projectId: string;
  keyOf: (id: string) => string | null;
  titleOf: (id: string) => string | undefined;
  onOpen: (id: string) => void;
}) {
  const recent = useProjectCommits(projectId).data?.recent ?? [];
  if (recent.length === 0) return null;
  return (
    <section className="st-queue" aria-labelledby="commits-h">
      <h3 id="commits-h">Recent commits</h3>
      <div role="list">
        {recent.map((c) => (
          <div key={c.sha} role="listitem" className={`st-commit ${styles.commit}`} title={`${c.author} · ${c.sha}`}>
            <GitCommitHorizontal aria-hidden="true" />
            <code>{c.shortSha}</code>
            <span className={styles.subject}>{c.subject}</span>
            <span className={styles.when}>
              {since(c.date)}
              {c.projectId !== projectId && ` · ${c.projectName}`}
            </span>
            {c.itemIds.map((id) => {
              const title = titleOf(id);
              return (
                title && (
                  <button key={id} type="button" className={styles.item} title={title} onClick={() => onOpen(id)}>
                    <code>{keyOf(id) ?? title}</code>
                  </button>
                )
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
