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

/** Where a card is: its column, and the cards above it there, the nearest first. */
export interface CardPlace {
  status: string;
  above: string[];
}

export function placeOf(board: Board, id: string): CardPlace | null {
  for (const { key, items } of board.columns) {
    const index = items.findIndex((i) => i.id === id);
    if (index >= 0) return { status: key, above: items.slice(0, index).map((i) => i.id).reverse() };
  }
  return null;
}

/**
 * Whether a card has left the column a move put it in, or the board. One read while the move was on its way still has the
 * card where it was, at an earlier revision: that is not leaving.
 */
export function movedOn(board: Board, id: string, move: { to: string; revision: number }): boolean {
  const card = board.columns.flatMap((c) => c.items).find((i) => i.id === id);
  return !card || (card.status !== move.to && card.revision > move.revision);
}

/** The move that puts a card back where it was: under the nearest card that was above it and still is in that column. */
export function moveBack(board: Board | undefined, place: CardPlace): { status: string } & Placement {
  const there = new Set(board?.columns.find((c) => c.key === place.status)?.items.map((i) => i.id));
  const after = place.above.find((id) => there.has(id));
  return { status: place.status, ...(after ? { after } : { position: "top" }) };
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

export type BoardView = "List" | "Kanban" | "Table";
export const BOARD_VIEWS: readonly BoardView[] = ["List", "Kanban", "Table"];

/** What the board shows: a search over key, title and tags, only blocked items, a milestone (null: none). */
export interface BoardFilter {
  query: string;
  blocked: boolean;
  /** undefined: every item; null: items without a milestone; a name: that milestone's items. */
  milestone: string | null | undefined;
}

export function matchesFilter(item: ItemSummary, { query, blocked, milestone }: BoardFilter): boolean {
  if (milestone !== undefined && item.milestone !== milestone) return false;
  if (blocked && !item.blocked) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.key ?? "", item.title, ...item.tags].join(" ").toLowerCase().includes(q);
}

/** The board's columns with only the items the filter keeps; `count` is what is shown. */
export function filterColumns(board: Board, filter: BoardFilter): BoardColumn[] {
  return board.columns.map((col) => {
    const items = col.items.filter((i) => matchesFilter(i, filter));
    return { ...col, items, count: items.length };
  });
}

/** The key of an item's first open blocker, when it is on this board. */
export function blockerKeys(board: Board): Map<string, string> {
  const keys = new Map<string, string>();
  for (const col of board.columns) for (const i of col.items) if (i.key) keys.set(i.id, i.key);
  return keys;
}

export const TABLE_COLUMNS = ["ID", "Item", "Status", "Priority", "Milestone", "Tag", "Blocked by"] as const;
/** A table sort: the column's index in TABLE_COLUMNS and 1 (ascending) or -1. */
export type TableSort = [number, number];

const keyNumber = (key: string | null) => {
  const n = key ? Number(key.slice(key.lastIndexOf("-") + 1)) : NaN;
  return Number.isFinite(n) ? n : Infinity;
};

/**
 * Rows for the table, sorted by one column like the studio's: status by column order, priority high first,
 * milestones in the project's order (none last), blocked by the blocker's number (unblocked last); ties by key.
 */
export function sortRows(board: Board, rows: RoadmapRow[], [field, dir]: TableSort, blockers: Map<string, string>): RoadmapRow[] {
  const position = new Map(board.columns.map((c, i) => [c.key, i]));
  const milestones = board.project.milestones ?? [];
  const value = ({ item }: RoadmapRow): string | number => {
    switch (field) {
      case 0:
        return keyNumber(item.key);
      case 1:
        return item.title;
      case 2:
        return position.get(item.status) ?? Infinity;
      case 3:
        return 3 - item.priority;
      case 4: {
        if (!item.milestone) return Infinity;
        const at = milestones.indexOf(item.milestone);
        return at < 0 ? milestones.length : at;
      }
      case 5:
        return item.tags[0] ?? "￿";
      default: {
        const first = item.blockedBy[0];
        return item.blocked && first ? keyNumber(blockers.get(first.id) ?? null) : Infinity;
      }
    }
  };
  return [...rows].sort((a, b) => {
    const av = value(a);
    const bv = value(b);
    const order = typeof av === "string" && typeof bv === "string" ? av.localeCompare(bv) : av === bv ? 0 : (av as number) < (bv as number) ? -1 : 1;
    return dir * order || keyNumber(a.item.key) - keyNumber(b.item.key) || a.item.title.localeCompare(b.item.title);
  });
}
