import type { Board, BoardColumn, ItemSummary, StatusKind } from "./api";

export interface Placement {
  position?: "top" | "bottom";
  after?: string;
  before?: string;
}

/** Placement that puts a card at `index` among `ids` (the destination column without the moving card). */
export function placementAt(ids: string[], index: number): Placement {
  if (ids.length === 0) return { position: "bottom" };
  if (index <= 0) return { before: ids[0]! };
  return { after: ids[Math.min(index, ids.length) - 1]! };
}

/** The board after moving `id` to `status` at `placement`, mirroring the server's ordering rules. */
export function moveCard(board: Board, id: string, status: string, placement: Placement): Board {
  const card = board.columns.flatMap((c) => c.items).find((i) => i.id === id);
  if (!card) return board;
  const moved: ItemSummary = { ...card, status };
  const columns = board.columns.map((col) => {
    const items = col.items.filter((i) => i.id !== id);
    if (col.key !== status) return { ...col, items, count: col.count - (items.length < col.items.length ? 1 : 0) };
    const sameColumn = card.status === status;
    let index = items.length;
    if (placement.position === "top") index = 0;
    else if (placement.before) index = Math.max(0, items.findIndex((i) => i.id === placement.before));
    else if (placement.after) index = items.findIndex((i) => i.id === placement.after) + 1;
    else if (sameColumn) index = col.items.findIndex((i) => i.id === id);
    items.splice(index, 0, moved);
    return { ...col, items, count: col.count + (sameColumn ? 0 : 1) };
  });
  return { ...board, columns };
}

export function patchCard(board: Board, id: string, patch: Partial<ItemSummary>): Board {
  return {
    ...board,
    columns: board.columns.map((col) => ({ ...col, items: col.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })),
  };
}

/** Items in motion (active and review columns), open (every column but done) and blocked open items. */
export function cardCounts(board: Board | undefined): { active: number; open: number; blocked: number } {
  let active = 0;
  let open = 0;
  let blocked = 0;
  for (const col of board?.columns ?? []) {
    if (col.kind === "active" || col.kind === "review") active += col.count;
    if (col.kind !== "done") {
      open += col.count;
      blocked += col.items.filter((i) => i.blocked).length;
    }
  }
  return { active, open, blocked };
}

const KIND_RANK: Record<StatusKind, number> = { done: 0, review: 1, active: 2, backlog: 3 };

export interface RoadmapRow {
  item: ItemSummary;
  column: BoardColumn;
}

export interface RoadmapSection {
  milestone: string | null;
  rows: RoadmapRow[];
  done: number;
}

/**
 * Items grouped by milestone in the project's order, unscheduled last; within a section by
 * status kind (done, review, active, backlog), then column position, then board order.
 */
export function roadmap(board: Board, milestones: string[]): RoadmapSection[] {
  const rows = board.columns
    .flatMap((column) => column.items.map((item) => ({ item, column })))
    .sort((a, b) => KIND_RANK[a.column.kind] - KIND_RANK[b.column.kind] || a.column.position - b.column.position);
  const names = [...milestones, ...new Set(rows.map((r) => r.item.milestone).filter((m): m is string => !!m && !milestones.includes(m)))];
  return [...names, null]
    .map((milestone) => {
      const mine = rows.filter((r) => r.item.milestone === milestone);
      return { milestone, rows: mine, done: mine.filter((r) => r.column.kind === "done").length };
    })
    .filter((s) => s.rows.length > 0);
}
