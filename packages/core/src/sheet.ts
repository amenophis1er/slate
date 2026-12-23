/**
 * A sheet artifact's content: columns and rows of cells, kept as JSON text. `parseSheet` accepts what an agent is
 * likely to write (columns as plain names, short rows) and `serializeSheet` writes one canonical form, a row per
 * line, so two revisions compare line by line. `applySheetOps` changes cells, rows and columns in place: a cell
 * written by the user and a row appended by an agent at the same time both land.
 */
import { z } from "zod";
import { SlateError, invalid } from "./errors.js";

export const SHEET_COLUMN_TYPES = ["text", "number", "checkbox"] as const;
export type SheetColumnType = (typeof SHEET_COLUMN_TYPES)[number];
export type SheetCell = string | number | boolean | null;

export interface SheetColumn {
  name: string;
  type: SheetColumnType;
}

export interface Sheet {
  columns: SheetColumn[];
  rows: SheetCell[][];
}

export const MAX_SHEET_COLUMNS = 200;
/** More rows than fit in an artifact's 1 MB: an empty one takes 8 bytes. */
export const MAX_SHEET_ROWS = 131_072;

const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const columnNameSchema = z.string().trim().min(1).max(200);
const columnTypeSchema = z.enum(SHEET_COLUMN_TYPES);
const columnSchema = z.union([columnNameSchema, z.object({ name: columnNameSchema, type: columnTypeSchema.optional() })]);
const sheetSchema = z.object({ columns: z.array(columnSchema).max(MAX_SHEET_COLUMNS), rows: z.array(z.array(cellSchema)).optional() });

/** A column given by its name (any case) or its number, from 1. */
const columnRefSchema = z.union([z.string().min(1), z.int().min(1)]);
/** One change to a sheet. Rows and columns are numbered from 1, as the grid shows them. */
export const sheetOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), row: z.int().min(1), column: columnRefSchema, value: cellSchema }),
  z.object({ op: z.literal("append"), rows: z.array(z.array(cellSchema)).min(1) }),
  z.object({ op: z.literal("insert"), at: z.int().min(1), rows: z.array(z.array(cellSchema)).min(1) }),
  z.object({ op: z.literal("remove_rows"), rows: z.array(z.int().min(1)).min(1) }),
  z.object({ op: z.literal("add_column"), name: columnNameSchema, type: columnTypeSchema.optional(), at: z.int().min(1).optional() }),
  z.object({ op: z.literal("remove_column"), column: columnRefSchema }),
  z.object({ op: z.literal("rename_column"), column: columnRefSchema, name: columnNameSchema.optional(), type: columnTypeSchema.optional() }),
]);
export type SheetOp = z.output<typeof sheetOpSchema>;

/** The type the cells of a column agree on: all numbers, all booleans, else text. */
function inferType(rows: SheetCell[][], index: number): SheetColumnType {
  const cells = rows.map((r) => r[index]).filter((c) => c !== null && c !== undefined && c !== "");
  if (cells.length === 0) return "text";
  if (cells.every((c) => typeof c === "number")) return "number";
  if (cells.every((c) => typeof c === "boolean")) return "checkbox";
  return "text";
}

function unique(columns: SheetColumn[]): void {
  const seen = new Set<string>();
  for (const c of columns) {
    const key = c.name.toLowerCase();
    if (seen.has(key)) throw invalid(`a sheet's column names are unique; '${c.name}' is there twice`);
    seen.add(key);
  }
}

/** A row as wide as the sheet: short rows are padded with empty cells, a longer one is refused. */
function fit(row: SheetCell[], width: number, what: string): SheetCell[] {
  if (row.length > width) throw invalid(`${what} has ${row.length} cells; the sheet has ${width} columns`);
  return row.length === width ? row : [...row, ...Array<null>(width - row.length).fill(null)];
}

/** The sheet in a piece of JSON text; fails with invalid_argument and says what is wrong. */
export function parseSheet(content: string): Sheet {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    throw invalid(`a sheet's content is JSON: {"columns": ["Name", "Price"], "rows": [["Tea", 4.5]]}. ${err instanceof Error ? err.message : ""}`.trim());
  }
  const parsed = sheetSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw invalid(`sheet: ${issue.path.join(".") || "content"}: ${issue.message}. Expected {"columns": [name or {name, type}], "rows": [[cell, ...]]}; a cell is text, a number, true, false or null`);
  }
  const width = parsed.data.columns.length;
  const rows = (parsed.data.rows ?? []).map((row, i) => fit(row, width, `row ${i + 1}`));
  const columns = parsed.data.columns.map((c, i): SheetColumn => (typeof c === "string" ? { name: c, type: inferType(rows, i) } : { name: c.name, type: c.type ?? inferType(rows, i) }));
  unique(columns);
  return { columns, rows };
}

/** The canonical text: the columns, then a row per line. */
export function serializeSheet(sheet: Sheet): string {
  const columns = sheet.columns.map((c) => `    ${JSON.stringify({ name: c.name, type: c.type })}`).join(",\n");
  const rows = sheet.rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n");
  return `{\n  "columns": [${columns ? `\n${columns}\n  ` : ""}],\n  "rows": [${rows ? `\n${rows}\n  ` : ""}]\n}\n`;
}

function columnIndex(sheet: Sheet, ref: string | number): number {
  const index = typeof ref === "number" ? ref - 1 : sheet.columns.findIndex((c) => c.name.toLowerCase() === ref.trim().toLowerCase());
  if (index < 0 || index >= sheet.columns.length) {
    throw invalid(`the sheet has no column ${typeof ref === "number" ? ref : `'${ref}'`}; its columns are ${sheet.columns.map((c) => `'${c.name}'`).join(", ") || "none yet"}`);
  }
  return index;
}

/** The sheet with each op applied in order; one that cannot be applied fails and names itself, and nothing is kept. */
export function applySheetOps(sheet: Sheet, ops: SheetOp[]): Sheet {
  const out: Sheet = { columns: sheet.columns.map((c) => ({ ...c })), rows: sheet.rows.map((r) => [...r]) };
  changeSheet(out, ops);
  return out;
}

/** The same, made to the sheet itself: a row or a column that stays is the object it was. */
export function changeSheet(out: Sheet, ops: SheetOp[]): void {
  ops.forEach((op, i) => {
    const where = `op ${i + 1} (${op.op})`;
    const rowAt = (n: number) => {
      if (n > out.rows.length) throw invalid(`${where}: the sheet has ${out.rows.length} rows; there is no row ${n}`);
      return n - 1;
    };
    try {
      switch (op.op) {
        case "set":
          out.rows[rowAt(op.row)]![columnIndex(out, op.column)] = op.value;
          break;
        case "append":
          out.rows.push(...op.rows.map((r, j) => fit(r, out.columns.length, `row ${j + 1} of the new rows`)));
          break;
        case "insert":
          if (op.at > out.rows.length + 1) throw invalid(`the sheet has ${out.rows.length} rows; rows can be inserted at 1 to ${out.rows.length + 1}`);
          out.rows.splice(op.at - 1, 0, ...op.rows.map((r, j) => fit(r, out.columns.length, `row ${j + 1} of the new rows`)));
          break;
        case "remove_rows": {
          const gone = new Set(op.rows.map(rowAt));
          out.rows = out.rows.filter((_, index) => !gone.has(index));
          break;
        }
        case "add_column": {
          if (out.columns.length >= MAX_SHEET_COLUMNS) throw invalid(`a sheet has at most ${MAX_SHEET_COLUMNS} columns`);
          const at = op.at === undefined ? out.columns.length : Math.min(op.at - 1, out.columns.length);
          out.columns.splice(at, 0, { name: op.name, type: op.type ?? "text" });
          for (const row of out.rows) row.splice(at, 0, null);
          unique(out.columns);
          break;
        }
        case "remove_column": {
          const at = columnIndex(out, op.column);
          out.columns.splice(at, 1);
          for (const row of out.rows) row.splice(at, 1);
          break;
        }
        case "rename_column": {
          const column = out.columns[columnIndex(out, op.column)]!;
          if (op.name !== undefined) column.name = op.name;
          if (op.type !== undefined) column.type = op.type;
          unique(out.columns);
          break;
        }
      }
    } catch (err) {
      if (err instanceof SlateError && !err.message.startsWith(where)) throw invalid(`${where}: ${err.message}`, { op: i });
      throw err;
    }
  });
}

/** The sheet as tab-separated text, with a header row: what pastes into a spreadsheet. */
export function sheetToTsv(sheet: Sheet): string {
  const cell = (c: SheetCell) => (c === null ? "" : String(c).replace(/[\t\r\n]+/g, " "));
  return [sheet.columns.map((c) => cell(c.name)), ...sheet.rows.map((r) => r.map(cell))].map((r) => r.join("\t")).join("\n");
}
