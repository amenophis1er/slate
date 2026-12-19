import type { Board, BoardColumn, ItemSummary, StatusKind } from "./api";

export type KindCounts = Record<StatusKind, number>;

export interface MilestoneSummary {
  /** null is the "No milestone" group. */
  name: string | null;
  total: number;
  counts: KindCounts;
  /** Items not done, in board order: review, then active, then backlog. */
  open: ItemSummary[];
}

export interface ProjectSummary {
  total: number;
  counts: KindCounts;
  blocked: number;
  milestones: MilestoneSummary[];
  /** The first milestone, in the project's order, that still has open items. */
  current: MilestoneSummary | null;
  /** The milestone after `current` that still has open items. */
  following: MilestoneSummary | null;
}

const zero = (): KindCounts => ({ backlog: 0, active: 0, review: 0, done: 0 });
const OPEN_RANK: Record<StatusKind, number> = { review: 0, active: 1, backlog: 2, done: 3 };

/** Milestones in the project's order, then any named only on items, then "No milestone" when it has items. */
export function summarize(board: Board): ProjectSummary {
  const rows = board.columns.flatMap((column) => column.items.map((item) => ({ item, column })));
  const declared = board.project.milestones;
  const names = [...declared, ...new Set(rows.map((r) => r.item.milestone).filter((m): m is string => !!m && !declared.includes(m)))];
  const milestones = [...names, null]
    .map((name): MilestoneSummary => {
      const mine = rows.filter((r) => r.item.milestone === name);
      const counts = zero();
      for (const r of mine) counts[r.column.kind]++;
      const open = mine
        .filter((r) => r.column.kind !== "done")
        .sort((a, b) => OPEN_RANK[a.column.kind] - OPEN_RANK[b.column.kind] || a.column.position - b.column.position)
        .map((r) => r.item);
      return { name, total: mine.length, counts, open };
    })
    .filter((m) => m.total > 0 || (m.name !== null && declared.includes(m.name)));
  const counts = zero();
  for (const m of milestones) for (const k of Object.keys(counts) as StatusKind[]) counts[k] += m.counts[k];
  const named = milestones.filter((m) => m.name !== null && m.open.length > 0);
  return {
    total: rows.length,
    counts,
    blocked: rows.filter((r) => r.column.kind !== "done" && r.item.blocked).length,
    milestones,
    current: named[0] ?? null,
    following: named[1] ?? null,
  };
}

export const percent = (done: number, total: number) => (total === 0 ? 0 : Math.round((done / total) * 100));

/** Items in columns of `kind`, in column then board order. */
export function itemsOfKind(board: Board, kind: StatusKind): { item: ItemSummary; column: BoardColumn }[] {
  return board.columns.filter((c) => c.kind === kind).flatMap((column) => column.items.map((item) => ({ item, column })));
}

export const firstColumn = (board: Board, kind: StatusKind) => board.columns.find((c) => c.kind === kind) ?? null;

/** The planning pages' four buckets, in Strata's ProgressSummary order: done, active, review, then the rest. */
export const PLAN_LABELS = ["Done", "In motion", "Ready to check", "Not started"];
export const planCounts = (c: KindCounts) => [c.done, c.active, c.review, c.backlog];

/**
 * Strata's work-row stage (0 to 4) for a column: the first backlog column is 0, later backlog columns 1,
 * then active 2, review 3 and done 4. It picks the row's icon and tone; the column's own label is shown.
 */
export function stageOf(board: Board, column: BoardColumn): 0 | 1 | 2 | 3 | 4 {
  if (column.kind === "backlog") return column.key === firstColumn(board, "backlog")?.key ? 0 : 1;
  return ({ active: 2, review: 3, done: 4 } as const)[column.kind];
}

export const itemsLeft = (n: number) => (n === 1 ? "1 item left" : `${n} items left`);

/** Every item of the board by id, with its column. */
export function itemIndex(board: Board): Map<string, { item: ItemSummary; column: BoardColumn }> {
  return new Map(board.columns.flatMap((column) => column.items.map((item) => [item.id, { item, column }] as const)));
}
