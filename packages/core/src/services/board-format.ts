import { parseDocument, visit } from "yaml";
import { z } from "zod";
import { invalid } from "../errors.js";
import { milestoneSchema, refTypeSchema, statusKeySchema, statusKindSchema } from "../schemas.js";
import type { RefType, StatusKind } from "../schemas.js";
import type { ItemDetail, Status } from "../types.js";

// The round-trip board format (SPEC section 3, "Board files"): one markdown file per project that
// reads as a checklist and parses back into the same board. Rendering is deterministic, so
// export -> import into an empty store -> export gives the same bytes.

export const BOARD_FORMAT_VERSION = 1;

/** Far more edits than an item gets; a number the database could not add to must not reach it. */
const MAX_REVISION = 1_000_000_000;

const PRIORITY = ["", "low", "medium", "high"] as const;
// From the schema, so a ref type that can be exported can always be read back.
const REF_LINE = new RegExp(`^- (${refTypeSchema.options.join("|")}) (.*)$`);
const ITEM_LINE = /^- \[([ xX])\] (.*)$/;
const ITEM_ANCHOR = /\s*<!--\s*slate\s+id:(\S+)\s+rev:(\S+)\s*-->\s*$/;
const DETAILS_OPEN = /^ {2}<details>\s*(<summary>.*<\/summary>)?\s*$/;
const DETAILS_CLOSE = "  </details>";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface BoardFileColumn {
  key: string;
  label: string;
  kind: StatusKind;
  isDefault: boolean;
}

export interface BoardFileRef {
  line: number;
  type: RefType;
  target: string;
  label: string | null;
}

export interface BoardFileItem {
  /** 1-based line of the item's checkbox line. */
  line: number;
  id: string | null;
  revision: number | null;
  checked: boolean;
  title: string;
  details: string | null;
  milestone: string | null;
  priority: number;
  tags: string[];
  blockedBy: string[];
  relates: string[];
  refs: BoardFileRef[];
  /** YYYY-MM-DD, only meaningful for items in a done column. */
  completedOn: string | null;
}

export interface BoardFileSection {
  line: number;
  column: BoardFileColumn;
  items: BoardFileItem[];
}

export interface BoardFileDocument {
  project: string | null;
  /** Undefined when the frontmatter has no description key, which leaves the project's unchanged. */
  description: string | null | undefined;
  columns: BoardFileColumn[];
  milestones: string[];
  sections: BoardFileSection[];
  /** The lines between the frontmatter and the first column, which repeat the name and description for readers. */
  header: { line: number; text: string }[];
  /** Other text the board has no place for, so writing the file from the board loses it: prose, YAML comments, unknown settings. */
  ignored: { line: number; text: string }[];
}

export interface BoardInput {
  name: string;
  description: string | null;
  milestones: string[];
  columns: Status[];
  /** Items per column key, in board order. */
  items: Map<string, ItemDetail[]>;
}

// ---------------------------------------------------------------------------------------------
// Rendering

/** A CommonMark code span holding `value` exactly. */
export function code(value: string): string {
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = longest > 0 || value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${pad}${value}${pad}${fence}`;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ");
}

function tag(value: string): string {
  return /^[^\s`#·,]+$/.test(value) ? `#${value}` : `#${code(value)}`;
}

const YAML_RESERVED = /^(true|false|null|yes|no|on|off|y|n|~)$/i;

/** A YAML scalar: plain when that is unambiguous, else a JSON string (valid YAML double-quoted). */
function scalar(value: string): string {
  if (/^[A-Za-z][A-Za-z0-9 ._/()+-]*$/.test(value) && !value.endsWith(" ") && !YAML_RESERVED.test(value)) return value;
  return JSON.stringify(value);
}

function frontmatter(board: BoardInput): string[] {
  const out = ["---", `slate: ${BOARD_FORMAT_VERSION}`, `project: ${scalar(board.name)}`];
  if (board.description) out.push(`description: ${scalar(board.description)}`);
  out.push("columns:");
  for (const c of board.columns) {
    out.push(`  - { key: ${scalar(c.key)}, label: ${scalar(c.label)}, kind: ${c.kind}${c.isDefault ? ", default: true" : ""} }`);
  }
  out.push(`milestones: [${board.milestones.map(scalar).join(", ")}]`, "---");
  return out;
}

function metaLine(item: ItemDetail, order: Map<string, number>, done: boolean): string | null {
  const byBoardOrder = (ids: string[]) =>
    [...ids].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || (a < b ? -1 : a > b ? 1 : 0));
  const parts: string[] = [];
  if (item.milestone) parts.push(code(item.milestone));
  if (item.priority > 0) parts.push(PRIORITY[item.priority]!);
  if (item.tags.length > 0) parts.push(item.tags.map(tag).join(" "));
  if (item.links.blockedBy.length > 0) parts.push(`blocked by ${byBoardOrder(item.links.blockedBy.map((l) => l.id)).map(code).join(", ")}`);
  if (item.links.relates.length > 0) parts.push(`relates ${byBoardOrder(item.links.relates.map((l) => l.id)).map(code).join(", ")}`);
  if (done && item.completedAt) parts.push(`done ${item.completedAt.slice(0, 10)}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function itemBlock(item: ItemDetail, order: Map<string, number>, done: boolean): string[] {
  const out = [`- [${done ? "x" : " "}] ${code(item.id)} ${oneLine(item.title)} <!-- slate id:${item.id} rev:${item.revision} -->`];
  const meta = metaLine(item, order, done);
  if (meta) out.push(`  - ${meta}`);
  for (const ref of item.refs) out.push(`  - ${ref.type} ${code(ref.target)}${ref.label ? ` — ${oneLine(ref.label)}` : ""}`);
  if (item.details) {
    out.push("  <details><summary>Details</summary>", "");
    for (const line of item.details.split("\n")) out.push(line === "" ? "" : `  ${line}`);
    out.push("", DETAILS_CLOSE);
  }
  return out;
}

/** The name and description for readers, between the frontmatter and the first column. */
export function headerLines(name: string, description: string | null | undefined): string[] {
  const out = ["", `# ${oneLine(name)}`];
  // A blockquote, so description lines can never read as a column heading or an item.
  if (description) out.push("", ...description.trim().split("\n").map((l) => (l ? `> ${l}` : ">")));
  return out;
}

export function renderBoard(board: BoardInput): string {
  const order = new Map<string, number>();
  for (const column of board.columns) for (const item of board.items.get(column.key) ?? []) order.set(item.id, order.size);

  const out = [...frontmatter(board), ...headerLines(board.name, board.description)];
  for (const column of board.columns) {
    out.push("", `## ${column.label}`);
    for (const item of board.items.get(column.key) ?? []) out.push("", ...itemBlock(item, order, column.kind === "done"));
  }
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// Parsing

function fail(line: number, message: string): never {
  throw invalid(`line ${line}: ${message}`, { line });
}

const frontmatterSchema = z.object({
  slate: z.literal(BOARD_FORMAT_VERSION, { error: `unsupported board format version; this slate reads version ${BOARD_FORMAT_VERSION}` }),
  project: z.string().optional(),
  description: z.string().nullable().optional(),
  columns: z
    .array(
      z.object({
        key: statusKeySchema,
        label: z.string().trim().min(1).max(100),
        kind: statusKindSchema,
        default: z.boolean().optional(),
      }),
    )
    .min(1),
  milestones: z.array(milestoneSchema).optional(),
});

/** Reads a code span starting at `i`. Returns its value and the index after it, or null if there is none. */
function readCodeSpan(s: string, i: number): { value: string; end: number } | null {
  let n = 0;
  while (s[i + n] === "`") n++;
  if (n === 0) return null;
  const fence = "`".repeat(n);
  let j = i + n;
  for (;;) {
    const close = s.indexOf(fence, j);
    if (close < 0) return null;
    if (s[close + n] === "`" || s[close - 1] === "`") {
      j = close + n;
      while (s[j] === "`") j++;
      continue;
    }
    let value = s.slice(i + n, close);
    if (value.length > 1 && value.startsWith(" ") && value.endsWith(" ") && value.trim() !== "") value = value.slice(1, -1);
    return { value, end: close + n };
  }
}

/** Splits on " · " outside code spans. */
function splitMeta(s: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === "`") {
      const span = readCodeSpan(s, i);
      if (span) {
        i = span.end;
        continue;
      }
    }
    if (s.startsWith(" · ", i)) {
      parts.push(s.slice(start, i));
      i += 3;
      start = i;
      continue;
    }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== "");
}

function wholeCodeSpan(s: string): string | null {
  const span = readCodeSpan(s, 0);
  return span && span.end === s.length ? span.value : null;
}

function idList(s: string, line: number): string[] {
  return s.split(",").map((part) => {
    const raw = part.trim();
    const id = wholeCodeSpan(raw) ?? raw;
    if (!/^[A-Za-z0-9_-]+$/.test(id)) fail(line, `'${raw}' is not an item id`);
    return id;
  });
}

function tagList(s: string, line: number): string[] {
  const tags: string[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === " ") {
      i++;
      continue;
    }
    if (s[i] !== "#") fail(line, `expected a #tag, found '${s.slice(i)}'`);
    i++;
    const span = s[i] === "`" ? readCodeSpan(s, i) : null;
    if (span) {
      tags.push(span.value);
      i = span.end;
      continue;
    }
    const end = s.indexOf(" ", i) < 0 ? s.length : s.indexOf(" ", i);
    const value = s.slice(i, end);
    if (!value) fail(line, "empty #tag");
    tags.push(value);
    i = end;
  }
  return tags;
}

function applyMeta(item: BoardFileItem, text: string, line: number): void {
  for (const part of splitMeta(text)) {
    const milestone = wholeCodeSpan(part);
    if (milestone !== null) {
      if (item.milestone !== null) fail(line, "an item has one milestone");
      item.milestone = milestone;
    } else if (PRIORITY.includes(part as (typeof PRIORITY)[number]) && part !== "") {
      item.priority = PRIORITY.indexOf(part as (typeof PRIORITY)[number]);
    } else if (part.startsWith("#")) {
      item.tags.push(...tagList(part, line));
    } else if (part.startsWith("blocked by ")) {
      item.blockedBy.push(...idList(part.slice("blocked by ".length), line));
    } else if (part.startsWith("relates ")) {
      item.relates.push(...idList(part.slice("relates ".length), line));
    } else if (part.startsWith("done ") && DATE.test(part.slice(5))) {
      item.completedOn = part.slice(5);
    } else {
      fail(line, `unknown metadata '${part}'; expected \`milestone\`, low|medium|high, #tags, 'blocked by', 'relates' or 'done YYYY-MM-DD'`);
    }
  }
}

function parseRef(type: string, rest: string, line: number): BoardFileRef {
  const span = readCodeSpan(rest, 0);
  if (!span) fail(line, `${type === "artifact" ? "an" : "a"} ${type} ref's target is a code span, for example: - ${type} \`target\``);
  const label = rest
    .slice(span.end)
    .trim()
    .replace(/^(—|--|-)\s*/, "")
    .trim();
  return { line, type: refTypeSchema.parse(type), target: span.value, label: label || null };
}

const FRONTMATTER_KEYS = Object.keys(frontmatterSchema.shape);
const COLUMN_KEYS = Object.keys(frontmatterSchema.shape.columns.element.shape);

function parseFrontmatter(lines: string[]): { meta: z.output<typeof frontmatterSchema>; next: number; ignored: BoardFileDocument["ignored"] } {
  if (lines[0] !== "---") fail(1, "a board file starts with '---' frontmatter");
  const close = lines.indexOf("---", 1);
  if (close < 0) fail(1, "the frontmatter is not closed with '---'");
  const yaml = parseDocument(lines.slice(1, close).join("\n"));
  let raw: unknown;
  try {
    if (yaml.errors.length > 0) throw yaml.errors[0]!;
    raw = yaml.toJS();
  } catch (err) {
    fail(2, `frontmatter is not valid YAML: ${(err as Error).message.split("\n")[0]}`);
  }
  const result = frontmatterSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    fail(1, `frontmatter ${issue.path.join(".") || "root"}: ${issue.message}`);
  }

  const ignored: BoardFileDocument["ignored"] = [];
  const ignore = (text: string) => ignored.push({ line: Math.max(1, lines.findIndex((l) => l.includes(text.split("\n")[0]!)) + 1), text });
  const comments = (at: { commentBefore?: string | null; comment?: string | null }) => [at.commentBefore, at.comment].forEach((c) => c && ignore(`#${c}`));
  comments(yaml);
  visit(yaml, { Node: (_, node) => comments(node) });
  const unknown = (value: object, known: string[]) => Object.keys(value).forEach((k) => known.includes(k) || ignore(k));
  unknown(raw as object, FRONTMATTER_KEYS);
  for (const column of (raw as { columns: object[] }).columns) unknown(column, COLUMN_KEYS);
  return { meta: result.data, next: close + 1, ignored };
}

export function parseBoard(text: string): BoardFileDocument {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const { meta, next, ignored } = parseFrontmatter(lines);

  const columns: BoardFileColumn[] = meta.columns.map((c) => ({ key: c.key, label: c.label, kind: c.kind, isDefault: c.default === true }));
  if (new Set(columns.map((c) => c.key)).size !== columns.length) fail(1, "column keys must be unique");
  if (new Set(columns.map((c) => c.label)).size !== columns.length) fail(1, "column labels must be unique");
  if (columns.filter((c) => c.isDefault).length !== 1) fail(1, "exactly one column must be 'default: true'");
  const byLabel = new Map(columns.map((c) => [c.label, c]));

  const header: BoardFileDocument["header"] = [];
  const sections: BoardFileSection[] = [];
  const seenIds = new Map<string, number>();
  let section: BoardFileSection | null = null;
  let item: BoardFileItem | null = null;

  for (let i = next; i < lines.length; i++) {
    const text = lines[i]!;
    const lineNo = i + 1;
    if (text.trim() === "") continue;

    if (text.startsWith("## ")) {
      const label = text.slice(3).trim();
      const column = byLabel.get(label);
      if (!column) fail(lineNo, `'${label}' is not a column in the frontmatter (${columns.map((c) => c.label).join(", ")})`);
      if (sections.some((s) => s.column.key === column.key)) fail(lineNo, `column '${label}' appears twice`);
      section = { line: lineNo, column, items: [] };
      sections.push(section);
      item = null;
      continue;
    }

    const itemMatch = ITEM_LINE.exec(text);
    if (itemMatch) {
      if (!section) fail(lineNo, "an item must be under a '## Column' heading");
      let rest = itemMatch[2]!;
      let id: string | null = null;
      let revision: number | null = null;
      const anchor = ITEM_ANCHOR.exec(rest);
      if (anchor) {
        id = anchor[1]!;
        revision = Number(anchor[2]);
        if (!/^\d+$/.test(anchor[2]!) || revision < 1 || revision > MAX_REVISION) fail(lineNo, `rev:${anchor[2]!.slice(0, 30)} is not a revision, a whole number from 1 to ${MAX_REVISION}; put back the one slate wrote, or export again`);
        rest = rest.slice(0, anchor.index);
        if (seenIds.has(id)) fail(lineNo, `item ${id} also appears on line ${seenIds.get(id)}`);
        seenIds.set(id, lineNo);
        const shown = `${code(id)} `;
        if (rest.startsWith(shown)) rest = rest.slice(shown.length);
      }
      const title = rest.trim();
      if (!title) fail(lineNo, "an item needs a title");
      item = {
        line: lineNo,
        id,
        revision,
        checked: itemMatch[1] !== " ",
        title,
        details: null,
        milestone: null,
        priority: 0,
        tags: [],
        blockedBy: [],
        relates: [],
        refs: [],
        completedOn: null,
      };
      section.items.push(item);
      continue;
    }

    if (!text.startsWith(" ")) {
      if (/^[-*+] /.test(text)) fail(lineNo, "not an item line; items look like '- [ ] Title'");
      (section ? ignored : header).push({ line: lineNo, text });
      continue; // free text between items is allowed and ignored
    }
    if (!item) fail(lineNo, "indented line outside an item");

    const opening = DETAILS_OPEN.exec(text);
    if (opening) {
      if (opening[1] && opening[1] !== "<summary>Details</summary>") ignored.push({ line: lineNo, text });
      // The details run until the next line that starts at column 0; the last "  </details>" closes them.
      let end = i + 1;
      while (end < lines.length && (lines[end] === "" || lines[end]!.startsWith(" "))) end++;
      let close = -1;
      for (let j = end - 1; j > i; j--) {
        if (lines[j] === DETAILS_CLOSE) {
          close = j;
          break;
        }
      }
      if (close < 0) fail(lineNo, "<details> is not closed with an indented </details>");
      let body = lines.slice(i + 1, close);
      if (body[0] === "") body = body.slice(1);
      if (body.at(-1) === "") body = body.slice(0, -1);
      const details = body.map((l) => l.replace(/^ {1,2}/, "")).join("\n");
      item.details = details === "" ? null : details;
      for (let j = close + 1; j < end; j++) if (lines[j]!.trim() !== "") fail(j + 1, "unexpected text after </details>");
      i = end - 1;
      continue;
    }

    if (!text.startsWith("  - ")) fail(lineNo, "expected '  - ' metadata, a ref, or <details>");
    if (item.details !== null) fail(lineNo, "metadata and refs go before <details>");
    const sub = text.slice(2);
    const ref = REF_LINE.exec(sub);
    if (ref) {
      item.refs.push(parseRef(ref[1]!, ref[2]!, lineNo));
      continue;
    }
    applyMeta(item, sub.slice(2), lineNo);
  }

  return {
    project: meta.project ?? null,
    description: meta.description,
    columns,
    milestones: meta.milestones ?? [],
    sections,
    header,
    ignored,
  };
}
