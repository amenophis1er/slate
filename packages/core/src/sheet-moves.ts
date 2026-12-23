/**
 * Edits of a sheet name rows and columns by number, as their author saw them. When someone else wrote meanwhile, the
 * same number may be another row. So each write of a sheet leaves where it took the rows and columns (`SheetMoves`), and
 * edits made to an earlier revision are renumbered through those (`renumber`). Where a row went is known for changes by
 * ops; a sheet written whole only shows rows that are certainly the same. An edit whose row is not found is not made.
 * A cell both wrote takes the edit, which tells whose value it went over.
 */
import { invalid } from "./errors.js";
import { type Sheet, type SheetCell, type SheetOp, changeSheet } from "./sheet.js";
import type { ArtifactAuthor } from "./types.js";

/** Of `of` rows (or columns), those that are among the `to` there are now: [from, to, how many next to each other], from 0. */
export interface Moved {
  of: number;
  to: number;
  runs: [from: number, to: number, count: number][];
}
/** Without rows or columns, all are where they were. */
export interface SheetMoves {
  rows?: Moved;
  columns?: Moved;
  /** The cells there were whose value it changed, where they are after it: [column, first row, how many below each other]. */
  cells?: [column: number, row: number, count: number][];
  /** The sheet was written whole: what is not in the runs may be there all the same. */
  whole?: true;
  /** Too scattered to keep: where the rows, columns and cells went is not known. */
  lost?: true;
}
/**
 * A sheet as the author of edits still has it, with all of them made, against revision R of it, which has them too:
 * what comes next is numbered on the former and said to be made to R. Without rows or columns, those are the same.
 */
export interface SheetView {
  /** Where the rows and columns they see are in R. */
  rows?: Moved | undefined;
  columns?: Moved | undefined;
  /** Of those not in R, the ones taken out for certain, from 0. */
  gone?: { rows: number[]; columns: number[] } | undefined;
  /** The cells of R whose value someone else wrote, and they have not seen: [column, first row, how many below each other, who]. */
  cells?: [column: number, row: number, count: number, author: ArtifactAuthor][] | undefined;
}
/** What a write did: its moves, and the ids of the edits it made. */
export interface SheetStep {
  moves: SheetMoves;
  ids: string[];
  /** The revision it made, or came to when it changed nothing. */
  revision: number;
  made: boolean;
  author: ArtifactAuthor;
}
/** An edit made to a cell whose value someone else had written since the revision the edit was made to. */
export interface Over {
  /** Which of the edits. */
  edit: number;
  /** Where the cell was in revision `revision`, the one before the edit, which has the value; from 0. */
  was: { row: number; column: number };
  revision: number;
  /** Where it is with all edits made, from 0. */
  now: { row: number; column: number };
  author: ArtifactAuthor;
}

const GONE = -1;
/** The most runs kept of one write; a write that scatters the sheet over more is not followed. */
export const MAX_SHEET_RUNS = 1000;

/** `target`: where each went, or GONE. Null when none moved. */
function moved(target: number[], to: number): Moved | null {
  if (target.length === to && target.every((t, i) => t === i)) return null;
  const runs: Moved["runs"] = [];
  target.forEach((t, i) => {
    if (t === GONE) return;
    const last = runs.at(-1);
    if (last && last[0] + last[2] === i && last[1] + last[2] === t) last[2]++;
    else runs.push([i, t, 1]);
  });
  return { of: target.length, to, runs };
}

function moves(rows: number[], toRows: number, columns: number[], toColumns: number, more: SheetMoves = {}): SheetMoves {
  const r = moved(rows, toRows);
  const c = moved(columns, toColumns);
  if ((r?.runs.length ?? 0) + (c?.runs.length ?? 0) + (more.cells?.length ?? 0) > MAX_SHEET_RUNS) {
    return { rows: { of: rows.length, to: toRows, runs: [] }, columns: { of: columns.length, to: toColumns, runs: [] }, lost: true };
  }
  return { ...(r ? { rows: r } : {}), ...(c ? { columns: c } : {}), ...more };
}

/** The sheet with `ops` made, and where they took its rows and columns: exactly, whatever the cells hold. */
export function applyWithMoves(sheet: Sheet, ops: SheetOp[]): { sheet: Sheet; moves: SheetMoves } {
  const out: Sheet = { columns: sheet.columns.map((c) => ({ ...c })), rows: sheet.rows.map((r) => [...r]) };
  const { columns, rows } = { columns: [...out.columns], rows: [...out.rows] };
  changeSheet(out, ops);
  const where = (before: object[], after: object[]) => {
    const at = new Map(after.map((x, i) => [x, i]));
    return before.map((x) => at.get(x) ?? GONE);
  };
  const [rowTo, columnTo] = [where(rows, out.rows), where(columns, out.columns)];
  const cells: NonNullable<SheetMoves["cells"]> = [];
  if (ops.some((op) => op.op === "set")) {
    columnTo.forEach((column, from) => {
      if (column === GONE) return;
      const changed = rowTo.flatMap((row, i) => (row !== GONE && out.rows[row]![column] !== sheet.rows[i]![from] ? [row] : [])).sort((a, b) => a - b);
      for (const row of changed) {
        const last = cells.at(-1);
        if (last && last[0] === column && last[1] + last[2] === row) last[2]++;
        else cells.push([column, row, 1]);
      }
    });
  }
  return { sheet: out, moves: moves(rowTo, out.rows.length, columnTo, out.columns.length, cells.length > 0 ? { cells } : {}) };
}

/**
 * Where a sheet written whole took the rows and columns it had. A column is the one of its name. A row is the same when
 * it holds the same cells and is the only one like it, before and after; one of several alike, or one with nothing in
 * it, only when the rows both above and below it lead to the same place. Without a column there was, rows that differed
 * in it alone look alike: then only those of their own cells are known.
 */
export function movesBetween(before: Sheet, after: Sheet): SheetMoves {
  const named = new Map(after.columns.map((c, i) => [c.name.toLowerCase(), i]));
  const columns = before.columns.map((c) => named.get(c.name.toLowerCase()) ?? GONE);
  const shared = columns.flatMap((to, from) => (to === GONE ? [] : [[from, to] as const]));
  const empty = (cell: SheetCell | undefined) => cell === null || cell === undefined || cell === "" || cell === false;
  const keys = (rows: SheetCell[][], side: 0 | 1) =>
    rows.map((r) => {
      const cells = shared.map((pair) => r[pair[side]] ?? null);
      return { key: JSON.stringify(cells), blank: cells.every(empty) };
    });
  const old = keys(before.rows, 0);
  const now = keys(after.rows, 1);
  const only = (rows: typeof old) => {
    const at = new Map<string, number>();
    rows.forEach((r, i) => at.set(r.key, r.blank || at.has(r.key) ? GONE : i));
    return at;
  };
  const [onlyOld, onlyNow] = [only(old), only(now)];
  const sure = old.map((r, i) => (onlyOld.get(r.key) === i ? (onlyNow.get(r.key) ?? GONE) : GONE));
  /** Each row as told by the one next to it, going down (`by` 1) or up; the edges of the sheet lead to each other. */
  const led = (by: 1 | -1) => {
    const out = [...sure];
    let from = by === 1 ? -1 : now.length;
    for (let i = by === 1 ? 0 : old.length - 1; i >= 0 && i < old.length; i += by) {
      if (out[i] === GONE && now[from + by]?.key === old[i]!.key) out[i] = from + by;
      from = out[i] === GONE ? Number.NaN : out[i]!;
    }
    return out;
  };
  const [down, up] = columns.includes(GONE) ? [sure, sure] : [led(1), led(-1)];
  return moves(
    old.map((_, i) => (down[i] === up[i] ? down[i]! : GONE)),
    now.length,
    columns,
    after.columns.length,
    { whole: true },
  );
}

/** Rows and columns by who they are rather than by number: those the edits were made to from 0, others below it. */
interface Places {
  rows: number[];
  columns: number[];
}
/** Those taken out for certain, by ops. */
interface Removed {
  rows: Set<number>;
  columns: Set<number>;
}

/** Those someone else took out go to `removed`; with new ones there it may be that they were moved, and none is certain. */
function follow(places: number[], by: Moved | undefined, fresh: () => number, removed: Set<number>, whole: boolean): number[] {
  if (!by) return places;
  const out = Array.from({ length: by.to }, () => 0);
  const filled = new Set<number>();
  const kept = new Set<number>();
  for (const [from, to, count] of by.runs) {
    for (let i = 0; i < count; i++) {
      out[to + i] = places[from + i]!;
      filled.add(to + i);
      kept.add(places[from + i]!);
    }
  }
  if (filled.size < by.to) removed.clear();
  else if (!whole) for (const p of places) if (!kept.has(p)) removed.add(p);
  return out.map((p, i) => (filled.has(i) ? p : fresh()));
}

/**
 * `ops`, numbered on `seen`, as numbered on `now`; both then have them made. Null when a row or a column they name is
 * not there now; what is to be removed and was already is left out. `set` is told of each cell written.
 */
function translate(seen: Places, now: Places, removed: Removed, ops: SheetOp[], fresh: () => number, set: (op: number, row: number, column: number) => void): SheetOp[] | null {
  /** Where among `there` something goes that was put at `index` of `here`: below what is above it, else above what is below. */
  const between = (here: number[], there: number[], index: number): number => {
    const above = there.indexOf(here[index - 1] ?? Number.NaN);
    if (above >= 0) return above + 1;
    const below = there.indexOf(here[index] ?? Number.NaN);
    if (below >= 0) return below;
    return index === 0 ? 0 : index >= here.length ? there.length : GONE;
  };
  const rowOf = (n: number, op: SheetOp, more = 0) => {
    if (n > seen.rows.length + more) throw invalid(`${op.op}: the sheet these ops were made to has ${seen.rows.length} rows; there is no row ${n}`);
    return seen.rows[n - 1] ?? Number.NaN;
  };
  const columnOf = (ref: string | number, op: SheetOp) => {
    if (Number(ref) > seen.columns.length) throw invalid(`${op.op}: the sheet these ops were made to has ${seen.columns.length} columns; there is no column ${ref}`);
    return seen.columns[Number(ref) - 1]!;
  };
  /** New rows with their cells under the columns they were written for; null when one of those is gone. */
  const widened = (rows: SheetCell[][]): SheetCell[][] | null => {
    if (seen.columns.length === now.columns.length && seen.columns.every((c, i) => c === now.columns[i])) return rows;
    const at = seen.columns.map((c) => now.columns.indexOf(c));
    if (rows.some((r) => r.some((cell, i) => cell !== null && (at[i] ?? GONE) === GONE))) return null;
    return rows.map((r) => {
      const out = Array<SheetCell>(now.columns.length).fill(null);
      r.forEach((cell, i) => cell !== null && (out[at[i]!] = cell));
      return out;
    });
  };
  const out: SheetOp[] = [];
  for (const [i, op] of ops.entries()) {
    if (op.op === "set") {
      const [r, c] = [rowOf(op.row, op), columnOf(op.column, op)];
      const [row, column] = [now.rows.indexOf(r), now.columns.indexOf(c)];
      if (row < 0 || column < 0) return null;
      set(i, r, c);
      out.push({ ...op, row: row + 1, column: column + 1 });
    } else if (op.op === "append" || op.op === "insert") {
      if (op.op === "insert") rowOf(op.at, op, 1);
      const rows = widened(op.rows);
      if (!rows) return null;
      const made = rows.map(fresh);
      if (op.op === "append") {
        seen.rows.push(...made);
        now.rows.push(...made);
        out.push({ ...op, rows });
      } else {
        const at = between(seen.rows, now.rows, op.at - 1);
        if (at < 0) return null;
        seen.rows.splice(op.at - 1, 0, ...made);
        now.rows.splice(at, 0, ...made);
        out.push({ ...op, at: at + 1, rows });
      }
    } else if (op.op === "remove_rows") {
      const gone = new Set(op.rows.map((n) => rowOf(n, op)));
      const rows = now.rows.flatMap((r, i) => (gone.has(r) ? [i + 1] : []));
      if (rows.length + [...gone].filter((r) => removed.rows.has(r)).length !== gone.size) return null;
      seen.rows = seen.rows.filter((r) => !gone.has(r));
      now.rows = now.rows.filter((r) => !gone.has(r));
      if (rows.length > 0) out.push({ ...op, rows });
    } else if (op.op === "add_column") {
      const index = Math.min(op.at === undefined ? seen.columns.length : op.at - 1, seen.columns.length);
      const at = op.at === undefined ? now.columns.length : between(seen.columns, now.columns, index);
      if (at < 0) return null;
      const made = fresh();
      seen.columns.splice(index, 0, made);
      now.columns.splice(at, 0, made);
      out.push({ ...op, at: at + 1 });
    } else {
      const c = columnOf(op.column, op);
      const column = now.columns.indexOf(c);
      if (column < 0 && !(op.op === "remove_column" && removed.columns.has(c))) return null;
      if (column >= 0) out.push({ ...op, column: column + 1 });
      if (op.op === "remove_column") {
        now.columns = now.columns.filter((x) => x !== c);
        seen.columns = seen.columns.filter((x) => x !== c);
      }
    }
  }
  return out;
}

/** The places a view tells of: those seen from 0, and the same ones where they are now. */
function opened(view: SheetView, rows: number, columns: number, fresh: () => number) {
  const wrong = () => invalid("view is not one of the revision these ops are made to");
  const axis = (by: Moved | undefined, there: number, gone: number[]) => {
    const seen = Array.from({ length: by?.of ?? there }, (_, i) => i);
    if (!by) return { seen, now: [...seen], removed: new Set<number>() };
    const now = Array<number>(there).fill(GONE);
    const found = new Set<number>();
    if (by.to !== there) throw wrong();
    for (const [from, to, count] of by.runs) {
      if (from + count > by.of || to + count > there) throw wrong();
      for (let i = 0; i < count; i++) {
        if (now[to + i] !== GONE || found.has(from + i)) throw wrong();
        now[to + i] = from + i;
        found.add(from + i);
      }
    }
    if (gone.some((g) => g >= by.of || found.has(g))) throw wrong();
    return { seen, now: now.map((p) => (p === GONE ? fresh() : p)), removed: new Set(gone) };
  };
  const [r, c] = [axis(view.rows, rows, view.gone?.rows ?? []), axis(view.columns, columns, view.gone?.columns ?? [])];
  const theirs = new Map<string, ArtifactAuthor>();
  for (const [column, row, count, author] of view.cells ?? []) {
    if (column >= columns || row + count > rows) throw wrong();
    for (let i = 0; i < count; i++) theirs.set(`${r.now[row + i]}:${c.now[column]}`, author);
  }
  return { seen: { rows: r.seen, columns: c.seen }, now: { rows: r.now, columns: c.now }, removed: { rows: r.removed, columns: c.removed }, theirs };
}

/** What `opened` opens again; undefined when there is nothing to tell. */
function viewOf(seen: Places, now: Places, removed: Removed, theirs: Map<string, ArtifactAuthor>): SheetView | undefined {
  const axis = (here: number[], there: number[], out: Set<number>) => {
    const at = new Map(there.map((p, i) => [p, i]));
    const target = here.map((p) => at.get(p) ?? GONE);
    return { by: moved(target, there.length), gone: here.flatMap((p, i) => (target[i] === GONE && out.has(p) ? [i] : [])) };
  };
  const [rows, columns] = [axis(seen.rows, now.rows, removed.rows), axis(seen.columns, now.columns, removed.columns)];
  const cells: NonNullable<SheetView["cells"]> = [];
  if (theirs.size > 0) {
    const known = new Set(seen.rows);
    now.columns.forEach((c, column) => {
      now.rows.forEach((r, row) => {
        const author = known.has(r) ? theirs.get(`${r}:${c}`) : undefined;
        if (author === undefined) return;
        const last = cells.at(-1);
        if (last && last[0] === column && last[1] + last[2] === row && last[3] === author) last[2]++;
        else cells.push([column, row, 1, author]);
      });
    });
  }
  const view: SheetView = {
    ...(rows.by ? { rows: rows.by } : {}),
    ...(columns.by ? { columns: columns.by } : {}),
    ...(rows.gone.length + columns.gone.length > 0 ? { gone: { rows: rows.gone, columns: columns.gone } } : {}),
    ...(cells.length > 0 ? { cells } : {}),
  };
  return Object.keys(view).length > 0 ? view : undefined;
}

/**
 * Edits (`ops`, with an id each if they may be sent again) numbered on an earlier revision, as they are to be made to
 * `sheet`, revision `revision`, which the `steps` since made of that one. Those a step has made already are left out.
 * `over` are the cells they are made to that someone else wrote since, also those of edits made already. Null when it is
 * not certain where one of them goes. With `edits.view` they are numbered on that. The view given back is that of their
 * author once they are made; null when a step went on after them with what they do not have.
 */
export function renumber(
  edits: { ops: SheetOp[]; ids: string[]; view?: SheetView | undefined },
  steps: SheetStep[],
  sheet: Sheet,
  revision: number,
): { ops: SheetOp[]; ids: string[]; over: Over[]; view: SheetView | null | undefined } | null {
  let last = 0;
  const fresh = () => --last;
  const count = (axis: "rows" | "columns", now: number) => steps.find((s) => s.moves[axis])?.moves[axis]?.of ?? now;
  /** `theirs`: the cells others wrote, and who did last. */
  const { seen, now, removed, theirs } = opened(edits.view ?? {}, count("rows", sheet.rows.length), count("columns", sheet.columns.length), fresh);
  let whole = true;
  const over: (Omit<Over, "now"> & { row: number; column: number })[] = [];
  let made = 0;
  /** `own` are the next edits, made to revision `on`. */
  const make = (own: SheetOp[], on: number) => {
    const before = { rows: [...now.rows], columns: [...now.columns] };
    const first = made;
    made += own.length;
    return translate(seen, now, removed, own, fresh, (op, row, column) => {
      const author = theirs.get(`${row}:${column}`);
      if (author === undefined) return;
      theirs.delete(`${row}:${column}`);
      over.push({ edit: first + op, was: { row: before.rows.indexOf(row), column: before.columns.indexOf(column) }, revision: on, author, row, column });
    });
  };
  for (const step of steps) {
    if (step.ids.length > 0 && step.ids[0] === edits.ids[made]) {
      const own = edits.ops.slice(made, made + step.ids.length);
      if (own.some((_, i) => edits.ids[made + i] !== step.ids[i]) || !make(own, step.made ? step.revision - 1 : step.revision)) return null;
      // The rest of that step came after these.
      if (own.length < step.ids.length) {
        whole = false;
        break;
      }
    } else {
      if (step.moves.lost) return null;
      now.rows = follow(now.rows, step.moves.rows, fresh, removed.rows, !!step.moves.whole);
      now.columns = follow(now.columns, step.moves.columns, fresh, removed.columns, !!step.moves.whole);
      for (const [column, row, count] of step.moves.cells ?? []) for (let i = 0; i < count; i++) theirs.set(`${now.rows[row + i]}:${now.columns[column]}`, step.author);
    }
  }
  const left = made;
  const ops = make(edits.ops.slice(left), revision);
  if (!ops) return null;
  const [rows, columns] = [new Map(now.rows.map((r, i) => [r, i])), new Map(now.columns.map((c, i) => [c, i]))];
  return {
    ops,
    ids: edits.ids.slice(left),
    view: whole ? viewOf(seen, now, removed, theirs) : null,
    over: over.flatMap(({ row, column, ...o }) => {
      const at = { row: rows.get(row), column: columns.get(column) };
      return at.row === undefined || at.column === undefined ? [] : [{ ...o, now: { row: at.row, column: at.column } }];
    }),
  };
}
