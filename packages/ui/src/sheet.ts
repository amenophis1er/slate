import type { Sheet, SheetCell, SheetColumnType, SheetOp } from "./api";

const EMPTY: Sheet = { columns: [], rows: [] };

/** The sheet in an artifact's content, which the server keeps in one form; an unreadable one shows as empty. */
export function readSheet(content: string): Sheet {
  try {
    const raw = JSON.parse(content) as Partial<Sheet>;
    return Array.isArray(raw.columns) && Array.isArray(raw.rows) ? { columns: raw.columns, rows: raw.rows } : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * The sheet as it will be once the server has applied `ops`, to show an edit at once. It mirrors the server's
 * `applySheetOps` for ops the grid itself issues, which are valid by construction; anything else is left to the server.
 */
export function withOps(sheet: Sheet, ops: SheetOp[]): Sheet {
  const columns = sheet.columns.map((c) => ({ ...c }));
  let rows = sheet.rows.map((r) => [...r]);
  const pad = (row: SheetCell[]) => [...row.slice(0, columns.length), ...Array<null>(Math.max(0, columns.length - row.length)).fill(null)];
  const at = (ref: string | number) => (typeof ref === "number" ? ref - 1 : columns.findIndex((c) => c.name.toLowerCase() === ref.toLowerCase()));
  for (const op of ops) {
    if (op.op === "set") {
      const row = rows[op.row - 1];
      const column = at(op.column);
      if (row && column >= 0 && column < columns.length) row[column] = op.value;
    } else if (op.op === "append") rows.push(...op.rows.map(pad));
    else if (op.op === "insert") rows.splice(op.at - 1, 0, ...op.rows.map(pad));
    else if (op.op === "remove_rows") {
      const gone = new Set(op.rows.map((n) => n - 1));
      rows = rows.filter((_, i) => !gone.has(i));
    } else if (op.op === "add_column") {
      const index = op.at === undefined ? columns.length : Math.min(op.at - 1, columns.length);
      columns.splice(index, 0, { name: op.name, type: op.type ?? "text" });
      for (const row of rows) row.splice(index, 0, null);
    } else if (op.op === "remove_column") {
      const index = at(op.column);
      if (index >= 0) {
        columns.splice(index, 1);
        for (const row of rows) row.splice(index, 1);
      }
    } else if (op.op === "rename_column") {
      const column = columns[at(op.column)];
      if (column) {
        if (op.name !== undefined) column.name = op.name;
        if (op.type !== undefined) column.type = op.type;
      }
    }
  }
  return { columns, rows };
}

/** What typing `text` into a cell of a column means: a number in a number column when it reads as one, nothing when empty. */
export function cellFrom(text: string, type: SheetColumnType): SheetCell {
  if (text === "") return null;
  if (type === "checkbox") return /^(true|yes|y|1|x)$/i.test(text.trim()) ? true : /^(false|no|n|0)$/i.test(text.trim()) ? false : text;
  if (type === "number") {
    const n = Number(text.trim().replace(/\s/g, "").replace(",", "."));
    return text.trim() !== "" && Number.isFinite(n) ? n : text;
  }
  return text;
}

export const cellText = (cell: SheetCell | undefined): string => (cell === null || cell === undefined ? "" : String(cell));

/** A name no column has yet: "Column 3", or the next free number. */
export function nextColumnName(sheet: Sheet): string {
  const taken = new Set(sheet.columns.map((c) => c.name.toLowerCase()));
  for (let n = sheet.columns.length + 1; ; n++) if (!taken.has(`column ${n}`)) return `Column ${n}`;
}

/** The sheet as tab-separated text with a header row: what pastes into a spreadsheet. */
export function toTsv(sheet: Sheet): string {
  const flat = (text: string) => text.replace(/[\t\r\n]+/g, " ");
  return [sheet.columns.map((c) => flat(c.name)), ...sheet.rows.map((r) => r.map((c) => flat(cellText(c))))].map((r) => r.join("\t")).join("\n");
}

/**
 * The ops that paste tab-separated `text` into the sheet with its top-left cell at (`row`, `column`), both from 0:
 * cells of existing rows are set, rows past the end are appended, and what falls right of the last column is dropped.
 */
export function pasteOps(sheet: Sheet, text: string, row: number, column: number): SheetOp[] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
  const ops: SheetOp[] = [];
  const added: SheetCell[][] = [];
  lines.forEach((cells, i) => {
    const target = row + i;
    const typed = cells.slice(0, sheet.columns.length - column).map((text, j) => cellFrom(text, sheet.columns[column + j]!.type));
    if (target < sheet.rows.length) typed.forEach((value, j) => ops.push({ op: "set", row: target + 1, column: column + j + 1, value }));
    else added.push([...Array<null>(column).fill(null), ...typed]);
  });
  if (added.length > 0) ops.push({ op: "append", rows: added });
  return ops;
}
