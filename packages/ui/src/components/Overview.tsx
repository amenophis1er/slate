import { ArrowRight, Check, CornerUpLeft, GitCommitHorizontal, Lock } from "lucide-react";
import type { Board, BoardColumn, ItemSummary, ProjectRecentCommit } from "../api";
import { since } from "../home";
import { type MilestoneSummary, firstColumn, itemsOfKind, percent, summarize } from "../overview";
import { useMoveItem, useProjectCommits } from "../queries";
import styles from "./Overview.module.css";
import { PriorityGlyph } from "./PriorityGlyph";
import { KindDot, Legend, MilestoneChip, ProgressBar } from "./Progress";
import { Ribbon } from "./Ribbon";

interface Props {
  board: Board;
  onOpen: (id: string) => void;
  onMilestone: (name: string | null) => void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n === 1 ? "one" : n} ${n === 1 ? one : many}`;

/** Where the project stands, what is moving, and what is waiting on you. */
export function Overview({ board, onOpen, onMilestone }: Props) {
  const move = useMoveItem();
  const s = summarize(board);
  const projectId = board.project.id;
  const doneColumn = firstColumn(board, "done");
  const backColumn = firstColumn(board, "active") ?? firstColumn(board, "backlog");
  const doing = itemsOfKind(board, "active");
  const checking = itemsOfKind(board, "review");
  const kinds = new Map(board.columns.flatMap((c) => c.items.map((i) => [i.id, c] as const)));
  const kindOf = (id: string) => kinds.get(id) ?? null;
  const titles = new Map(board.columns.flatMap((c) => c.items.map((i) => [i.id, i.title] as const)));
  // With no named milestone left open, what's next is the open work without one.
  const upNext = s.current ?? s.milestones.find((m) => m.name === null && m.open.length > 0) ?? null;

  return (
    <div className={styles.overview}>
      <section className={styles.top} aria-labelledby="overview-title">
        <div className={styles.headline}>
          <h1 id="overview-title" className={styles.title}>
            {board.project.name}
          </h1>
          <p className={styles.summary}>
            <strong>
              {s.counts.done} of {s.total} done
            </strong>{" "}
            ({percent(s.counts.done, s.total)}%).
            {s.current && (
              <>
                {" "}
                You're on <strong>{s.current.name}</strong>
                {s.current.open.length === 1 ? ", one item away from finishing it." : `, ${s.current.open.length} items left.`}
              </>
            )}
            {s.total > 0 && doing.length === 0 && " Nothing is in progress right now."}
          </p>
          <Legend />
        </div>
        <Ribbon milestones={s.milestones} current={s.current} onSelect={onMilestone} />
      </section>

      {s.total === 0 ? (
        <p className="caption">No items yet. Press n on the board to add one.</p>
      ) : (
        <div className={styles.body}>
          <div className={styles.main}>
            {doing.length > 0 && (
              <section aria-labelledby="doing-h">
                <h2 id="doing-h" className={styles.section}>
                  <KindDot kind="active" />
                  Doing now <span className={styles.count}>{doing.length}</span>
                </h2>
                <ul className={styles.list}>
                  {doing.map(({ item, column }) => (
                    <li key={item.id}>
                      <Row item={item} onOpen={onOpen}>
                        {/* The column's name only tells something when work sits in more than one. */}
                        {new Set(doing.map((d) => d.column.key)).size > 1 && <StatusChip column={column} />}
                      </Row>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-labelledby="check-h">
              <h2 id="check-h" className={styles.section}>
                <KindDot kind="review" />
                Ready for you to check <span className={styles.count}>{checking.length}</span>
              </h2>
              {checking.length === 0 ? (
                <p className="caption">Nothing waiting for you.</p>
              ) : (
                <>
                  <p className={styles.lede}>Built and waiting. Try each one, then mark it done or send it back.</p>
                  <ul className={styles.list}>
                    {checking.map(({ item }) => (
                      <li key={item.id}>
                        <Row item={item} onOpen={onOpen}>
                          {backColumn && (
                            <button
                              type="button"
                              className="btn"
                              title={`Send back to ${backColumn.label}`}
                              onClick={() =>
                                move.mutate({
                                  id: item.id,
                                  projectId,
                                  status: backColumn.key,
                                  position: "top",
                                })
                              }
                            >
                              <CornerUpLeft size={14} strokeWidth={2} aria-hidden="true" />
                              <span className={styles.wide}>Send back</span>
                            </button>
                          )}
                          {doneColumn && (
                            <button
                              type="button"
                              className={`btn ${styles.done}`}
                              onClick={() =>
                                move.mutate({
                                  id: item.id,
                                  projectId,
                                  status: doneColumn.key,
                                  position: "top",
                                })
                              }
                            >
                              <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                              Mark done
                            </button>
                          )}
                        </Row>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            {upNext && <UpNext milestone={upNext} kindOf={kindOf} onOpen={onOpen} onMore={() => onMilestone(upNext.name)} />}
          </div>

          <aside className={styles.aside} aria-label="Progress">
            <section className={styles.panel} aria-labelledby="stands-h">
              <h2 id="stands-h" className={styles.panelTitle}>
                Where everything stands
              </h2>
              <ProgressBar counts={s.counts} total={s.total} thick />
              <dl className={styles.stats}>
                {(
                  [
                    ["Done", s.counts.done],
                    ["Doing now", s.counts.active],
                    ["Ready to check", s.counts.review],
                    ["Not started", s.counts.backlog],
                  ] as const
                ).map(([label, n]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{n}</dd>
                  </div>
                ))}
              </dl>
              <p className={`${styles.blocked} ${s.blocked ? styles.isBlocked : ""}`}>
                {s.blocked ? <Lock size={14} strokeWidth={2} aria-hidden="true" /> : <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                {s.blocked ? `${count(s.blocked, "item")} blocked.` : "Nothing is blocked."}
              </p>
            </section>
            <RecentCommits projectId={projectId} titleOf={(id) => titles.get(id)} onOpen={onOpen} />
            {s.following && (
              <section aria-labelledby="then-h">
                <h2 id="then-h" className={styles.thenTitle}>
                  Then, in {s.following.name}
                </h2>
                <ul className={styles.then}>
                  {s.following.open.slice(0, 5).map((item) => (
                    <li key={item.id}>
                      <button type="button" onClick={() => onOpen(item.id)}>
                        {item.title}
                      </button>
                    </li>
                  ))}
                </ul>
                {s.following.open.length > 5 && (
                  <button type="button" className={styles.more} onClick={() => onMilestone(s.following!.name)}>
                    {s.following.open.length - 5} more on the roadmap
                  </button>
                )}
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function Row({
  item,
  onOpen,
  showMilestone = true,
  children,
}: {
  item: ItemSummary;
  onOpen: (id: string) => void;
  /** Off where every row shares the milestone named in the heading. */
  showMilestone?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.row}>
      <button type="button" className={styles.open} onClick={() => onOpen(item.id)}>
        <span className={styles.itemTitle}>{item.title}</span>
        <span className={styles.meta}>
          {showMilestone && item.milestone && <MilestoneChip name={item.milestone} />}
          <PriorityGlyph priority={item.priority} />
          {item.blocked && (
            <span className={styles.lock}>
              <Lock size={13} strokeWidth={2} aria-hidden="true" />
              Blocked
            </span>
          )}
          {item.tags.length > 0 && <span className={styles.tags}>{item.tags.join(", ")}</span>}
        </span>
      </button>
      <span className={styles.actions}>{children}</span>
    </div>
  );
}

function StatusChip({ column }: { column: BoardColumn }) {
  return (
    <span className={styles.status}>
      <ArrowRight size={14} strokeWidth={2.5} aria-hidden="true" />
      {column.label}
    </span>
  );
}

/** What is left in the current milestone and not already moving or waiting on you, in board order. */
function UpNext({
  milestone,
  kindOf,
  onOpen,
  onMore,
}: {
  milestone: MilestoneSummary;
  kindOf: (id: string) => BoardColumn | null;
  onOpen: (id: string) => void;
  onMore: () => void;
}) {
  const next = milestone.open.filter((item) => kindOf(item.id)?.kind === "backlog");
  if (next.length === 0) return null;
  return (
    <section aria-labelledby="next-h">
      <h2 id="next-h" className={styles.section}>
        <KindDot kind="backlog" />
        {milestone.name ? `Up next in ${milestone.name}` : "Up next"} <span className={styles.count}>{next.length}</span>
      </h2>
      <ul className={styles.list}>
        {next.slice(0, 5).map((item) => (
          <li key={item.id}>
            <Row item={item} onOpen={onOpen} showMilestone={false}>
              <span className={styles.column}>{kindOf(item.id)?.label}</span>
            </Row>
          </li>
        ))}
      </ul>
      {next.length > 5 && (
        <button type="button" className={styles.more} onClick={onMore}>
          {next.length - 5} more on the roadmap
        </button>
      )}
    </section>
  );
}

/** The project's newest commits that mention or are attached to its items, each naming its items. */
function RecentCommits({
  projectId,
  titleOf,
  onOpen,
}: {
  projectId: string;
  titleOf: (id: string) => string | undefined;
  onOpen: (id: string) => void;
}) {
  const recent = useProjectCommits(projectId).data?.recent ?? [];
  if (recent.length === 0) return null;
  return (
    <section aria-labelledby="commits-h">
      <h2 id="commits-h" className={styles.thenTitle}>
        Recent commits
      </h2>
      <ul className={styles.commits}>
        {recent.map((c: ProjectRecentCommit) => (
          <li key={c.sha} title={`${c.author} · ${c.sha}`}>
            <span className={styles.commitSubject}>
              <GitCommitHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
              <span className={styles.subjectText}>{c.subject}</span>
            </span>
            <span className={styles.commitMeta}>
              <span className="mono-sm">{c.shortSha}</span> · {since(c.date)}
              {c.projectId !== projectId && ` · ${c.projectName}`}
            </span>
            {c.itemIds.map((id) => {
              const title = titleOf(id);
              return (
                title && (
                  <button key={id} type="button" className={styles.commitItem} onClick={() => onOpen(id)}>
                    {title}
                  </button>
                )
              );
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}
