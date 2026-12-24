import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Flag, LockKeyhole, Plus } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { type Board as BoardData, type BoardColumn, api } from "../api";
import { type BoardView, type TableSort, TABLE_COLUMNS, blockerKeys, filterColumns, placementAt, sortRows } from "../board";
import { useFlip } from "../flip";
import { useKeys } from "../keys";
import { summarize } from "../overview";
import { keys, useMoveItem, useProjectPrs } from "../queries";
import { BoardHeader, BoardSearch, BoardViews, Button, DataTable, EmptyState, GroupedList } from "../vendor/strata";
import styles from "./Board.module.css";
import { ChecklistMark, ItemFace } from "./Card";
import { Column } from "./Column";
import { NewItem } from "./NewItem";
import { PRIORITY_NAMES } from "./PriorityGlyph";
import { PrIndex } from "./PullRequests";

export type { BoardView } from "../board";

interface Props {
  board: BoardData;
  selectedId: string | null;
  /** The command palette asked for the new item input. */
  createPending?: boolean;
  onCreateStarted?: () => void;
  onSelect: (id: string) => void;
  onOpen: (id: string, options?: { blocker?: boolean }) => void;
  /** List, Kanban or Table; the board keeps its own choice when the app does not hold it. */
  view?: BoardView;
  onView?: (view: BoardView) => void;
  /** The milestone filter: undefined shows every item, null the items without a milestone. */
  milestone?: string | null;
  /** Changes the milestone filter (the phone-width picker, Clear filters). */
  onMilestone?: (milestone: string | null | undefined) => void;
}

interface Drop {
  column: string;
  index: number;
}

// Prefer whatever is under the pointer (cards before lanes); fall back to the nearest lane.
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length > 0) return [...hits].sort((a, b) => Number(String(a.id).startsWith("column:")) - Number(String(b.id).startsWith("column:")));
  return closestCorners(args);
};

const NO_PRS = {};
const NO_MILESTONE = "\u0000none";

export function Board({ board, selectedId, createPending = false, onCreateStarted, onSelect, onOpen, view: heldView, onView, milestone, onMilestone }: Props) {
  /** The lane the new item input is in, or null. */
  const [creating, setCreating] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [query, setQuery] = useState("");
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [ownView, setOwnView] = useState<BoardView>(heldView ?? "Kanban");
  const [sort, setSort] = useState<TableSort>([2, 1]);
  const root = useRef<HTMLElement>(null);
  const qc = useQueryClient();
  const move = useMoveItem();
  const create = useMutation({
    mutationFn: api.createItem,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.board(board.project.id) }),
  });
  useFlip(root, board);

  const view = heldView ?? ownView;
  // The table has no room for them, so it does not ask.
  const prs = useProjectPrs(view === "Table" ? null : board.project.id).data?.items;
  const changeView = (next: BoardView) => (onView ? onView(next) : setOwnView(next));
  const projectId = board.project.id;
  const all = board.columns.flatMap((c) => c.items);
  const lanes = filterColumns(board, { query, blocked: blockedOnly, milestone });
  const blockers = blockerKeys(board);
  const rows = lanes.flatMap((column) => column.items.map((item) => ({ item, column })));
  const ordered = view === "Table" ? sortRows(board, rows, sort, blockers).map((r) => r.item) : rows.map((r) => r.item);
  const defaultColumn = board.columns.find((c) => c.isDefault) ?? board.columns[0];
  const active = activeId ? all.find((i) => i.id === activeId) : undefined;
  const filtered = query.trim() !== "" || blockedOnly || milestone !== undefined;
  const blockedCount = all.filter((i) => i.blocked).length;
  const waitingOn = (id: string) => {
    const first = all.find((i) => i.id === id)?.blockedBy[0];
    return first ? blockers.get(first.id) : undefined;
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!createPending) return;
    setCreating(defaultColumn?.key ?? null);
    onCreateStarted?.();
  }, [createPending, onCreateStarted, defaultColumn?.key]);

  useEffect(() => {
    if (!selectedId) return;
    root.current?.querySelector(`[data-card-id="${CSS.escape(selectedId)}"], [data-item-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedId, view]);

  /** Moves an item to `index` among the cards on show in `status` (or its bottom), placed next to a visible neighbour. */
  function moveTo(id: string, status: string, index: number | "bottom") {
    const column = lanes.find((c) => c.key === status);
    const card = all.find((c) => c.id === id);
    if (!column || !card) return;
    const others = column.items.map((i) => i.id).filter((i) => i !== id);
    if (card.status === status) {
      const current = column.items.findIndex((i) => i.id === id);
      if (index === "bottom" ? current === column.items.length - 1 : current === index) return;
    }
    const placement = index === "bottom" || others.length === 0 ? { position: "bottom" as const } : placementAt(others, index);
    move.mutate({ id, projectId, status, ...placement });
  }

  function target(e: DragMoveEvent): Drop | null {
    const key = e.over?.data.current?.column as string | undefined;
    const column = lanes.find((c) => c.key === key);
    const rect = e.active.rect.current.translated;
    if (!column || !rect) return null;
    const y = rect.top + rect.height / 2;
    const others = [...(root.current?.querySelectorAll<HTMLElement>(`[data-column="${CSS.escape(column.key)}"] [data-card-id]`) ?? [])].filter(
      (el) => el.dataset.cardId !== e.active.id,
    );
    const index = others.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return { column: column.key, index: index < 0 ? others.length : index };
  }

  function onDragMove(e: DragMoveEvent) {
    const next = target(e);
    setDrop((prev) => (prev?.column === next?.column && prev?.index === next?.index ? prev : next));
  }

  function onDragEnd(e: DragEndEvent) {
    const landing = target(e);
    setActiveId(null);
    setDrop(null);
    if (!landing) return;
    moveTo(String(e.active.id), landing.column, landing.index);
  }

  function clearFilters() {
    setQuery("");
    setBlockedOnly(false);
    if (milestone !== undefined) onMilestone?.(undefined);
  }

  useKeys((e) => {
    const index = ordered.findIndex((c) => c.id === selectedId);
    const selected = index >= 0 ? ordered[index] : undefined;
    if (e.key === "n") setCreating(defaultColumn?.key ?? null);
    else if (e.key === "/") root.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    else if (e.key === "j") {
      const next = ordered[Math.min(index + 1, ordered.length - 1)];
      if (next) onSelect(next.id);
    } else if (e.key === "k") {
      const prev = ordered[Math.max(index - 1, 0)];
      if (prev) onSelect(prev.id);
    } else if (e.key === "e" && selected) onOpen(selected.id);
    else if (e.key === "b" && selected) onOpen(selected.id, { blocker: true });
    else if (/^[1-9]$/.test(e.key) && selected) {
      const column = board.columns[Number(e.key) - 1];
      if (!column) return false;
      if (column.key !== selected.status) moveTo(selected.id, column.key, "bottom");
    } else return false;
  }, !activeId);

  const newItem = (status: string) => (
    <NewItem
      key={`new:${status}`}
      onCreate={(title) => {
        // A new item joins the milestone on show (the server takes it), and the search and Blocked filter let it be seen.
        create.mutate({ projectId, title, status, position: "top", ...(milestone ? { milestone } : {}) });
        setQuery("");
        setBlockedOnly(false);
      }}
      onClose={() => setCreating(null)}
    />
  );

  const searchKeys = (e: ReactKeyboardEvent) => {
    if (e.key !== "Escape" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    e.stopPropagation();
    if (query) setQuery("");
    else e.target.blur();
  };

  const milestones = summarize(board).milestones;
  let body;
  if (ordered.length === 0 && creating === null) {
    body = filtered ? (
      <EmptyState title="No matching items" action="Clear filters" onAction={clearFilters} />
    ) : (
      <EmptyState title="No items yet" action="Create your first item" onAction={() => setCreating(defaultColumn?.key ?? null)} />
    );
  } else if (view === "Table") {
    body = (
      <div className={styles.table}>
        {creating !== null && newItem(creating)}
        <BoardTable
          board={board}
          rows={sortRows(board, rows, sort, blockers)}
          sort={sort}
          onSort={setSort}
          selectedId={selectedId}
          blockers={blockers}
          onOpen={onOpen}
          onStatus={(id, status) => moveTo(id, status, "bottom")}
        />
      </div>
    );
  } else {
    body = (
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={(e) => setActiveId(String(e.active.id))}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          setDrop(null);
        }}
      >
        {lanes.map((column) => (
          <Column
            key={column.key}
            column={column}
            activeId={activeId}
            dropIndex={drop?.column === column.key ? drop.index : null}
            selectedId={selectedId}
            verbose={view === "Kanban"}
            waitingOn={waitingOn}
            onOpen={onOpen}
            onAdd={() => setCreating(column.key)}
          >
            {creating === column.key && newItem(column.key)}
          </Column>
        ))}
        <DragOverlay dropAnimation={null}>
          {active && <ItemFace item={active} waitingOn={waitingOn(active.id)} verbose={view === "Kanban"} finished={board.columns.find((c) => c.key === active.status)?.kind === "done"} dragging tabIndex={-1} />}
        </DragOverlay>
      </DndContext>
    );
  }

  return (
    <section ref={root} className={styles.screen} aria-label="Board">
      <BoardHeader count={ordered.length}>
        <div className={styles.search} onKeyDown={searchKeys}>
          <BoardSearch value={query} onChange={setQuery} />
        </div>
        <Button aria-pressed={blockedOnly} onClick={() => setBlockedOnly(!blockedOnly)}>
          <LockKeyhole aria-hidden="true" />
          Blocked · {blockedCount}
        </Button>
        <Button tone="primary" onClick={() => setCreating(defaultColumn?.key ?? null)}>
          <Plus aria-hidden="true" />
          New item
        </Button>
      </BoardHeader>
      <BoardViews view={view} onChange={changeView} />
      {onMilestone && milestones.length > 0 && (
        <div className={`st-mobile-milestone ${styles.milestone}`}>
          <Flag aria-hidden="true" />
          <select
            aria-label="Filter by milestone"
            value={milestone === undefined ? "" : milestone === null ? NO_MILESTONE : milestone}
            onChange={(e) => onMilestone(e.target.value === "" ? undefined : e.target.value === NO_MILESTONE ? null : e.target.value)}
          >
            <option value="">All milestones</option>
            {milestones.map((m) => (
              <option key={m.name ?? NO_MILESTONE} value={m.name ?? NO_MILESTONE}>
                {m.name ?? "No milestone"}
              </option>
            ))}
          </select>
          <span role="status">
            {ordered.length} {ordered.length === 1 ? "item" : "items"}
          </span>
        </div>
      )}
      <GroupedList view={view} key={view}>
        <PrIndex.Provider value={prs ?? NO_PRS}>{body}</PrIndex.Provider>
      </GroupedList>
    </section>
  );
}

interface TableProps {
  board: BoardData;
  rows: { item: BoardData["columns"][number]["items"][number]; column: BoardColumn }[];
  sort: TableSort;
  onSort: (sort: TableSort) => void;
  selectedId: string | null;
  blockers: Map<string, string>;
  onOpen: (id: string) => void;
  onStatus: (id: string, status: string) => void;
}

/** The board as Strata's sortable DataTable, as in the studio's Table view: a status select per row, no dragging. */
function BoardTable({ board, rows, sort, onSort, selectedId, blockers, onOpen, onStatus }: TableProps) {
  return (
    <DataTable columns={TABLE_COLUMNS} sort={sort} onSort={onSort}>
      {rows.map(({ item, column }) => {
        const first = item.blocked ? item.blockedBy[0] : undefined;
        const label = item.key ?? item.title;
        return (
          <tr key={item.id} data-item-id={item.id} className={item.id === selectedId ? "st-selected" : ""}>
            <td>
              <code>{item.key}</code>
            </td>
            <td>
              <button type="button" onClick={() => onOpen(item.id)}>
                {item.title}
              </button>
              {item.checklist && <ChecklistMark {...item.checklist} finished={column.kind === "done"} />}
            </td>
            <td>
              <select aria-label={`Status for ${label}`} value={item.status} onChange={(e) => onStatus(item.id, e.target.value)}>
                {board.columns.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </td>
            <td className={item.priority >= 3 ? "st-high-priority" : ""}>{PRIORITY_NAMES[item.priority] ?? "None"}</td>
            <td>{item.milestone ?? "—"}</td>
            <td title={item.tags.length > 1 ? item.tags.join(" · ") : undefined}>{item.tags[0] ?? "—"}</td>
            <td>
              {first ? (
                <button type="button" className="st-blocker" title={`Blocked by ${item.blockedBy.map((b) => b.title).join(", ")}`} onClick={() => onOpen(first.id)}>
                  <LockKeyhole aria-hidden="true" />
                  {blockers.get(first.id) ?? "Blocked"}
                  {item.blockedBy.length > 1 && ` +${item.blockedBy.length - 1}`}
                </button>
              ) : (
                "—"
              )}
            </td>
          </tr>
        );
      })}
    </DataTable>
  );
}

/** The board's keys, in the footer under the board, as the studio draws them. Hidden at phone width. */
export function BoardKeys({ columns }: { columns: number }) {
  return (
    <footer className={styles.keys} aria-label="Keyboard shortcuts">
      <kbd>j</kbd>
      <kbd>k</kbd> Navigate <kbd>e</kbd> Open <kbd>1–{Math.min(columns, 9)}</kbd> Move to stage <kbd>n</kbd> New item <kbd>b</kbd> Blocker{" "}
      <kbd>esc</kbd> Back
    </footer>
  );
}
