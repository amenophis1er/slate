import { lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { type IgnoreCheck, ignoreChecker } from "../git.js";
import { idSchema } from "../schemas.js";
import type { Item, TodoComment, TodoScan } from "../types.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import { lineSuffix, looksBinary, splitFileTarget } from "./refs.js";
import { ITEM_SELECT, projectRow, toItem } from "./rows.js";
import type { StatusService } from "./statuses.js";

/** Files larger than this are skipped: generated or vendored, not where TODOs live. */
export const MAX_TODO_FILE_BYTES = 1024 * 1024;
/** The scan stops after reading this many files, or finding this many comments (`truncated`). */
export const MAX_TODO_FILES = 20_000;
export const MAX_TODOS = 1000;
const MAX_TITLE = 200;
/** `items.createMany` takes at most 500 items per call. */
const CREATE_BATCH = 500;
/** Never descended into, ignored or not. */
const SKIP_DIRS = new Set([".git", "node_modules"]);

/**
 * A TODO or FIXME marker opening a comment: after `//`, `#`, `/*`, a block comment's `*`, `<!--`,
 * `--` or `;`, upper case, optionally with an owner (`TODO(amen):`). A `//` that ends a URL scheme
 * (`https://`) does not count, nor an opener right after a word character or a quote (`"// TODO"`).
 */
const MARKER = /(?:^|[^\w:/"'`])(?:\/{2,}|#+|\/\*+|\*|<!--|--|;+)\s*(TODO|FIXME)\b(?:\([^)]*\))?:?\s*(.*)$/;
/** In markdown `#` is a heading and `*` a list item: only HTML comments count. */
const MARKDOWN_MARKER = /<!--\s*(TODO|FIXME)\b(?:\([^)]*\))?:?\s*(.*)$/;
const MARKDOWN = /\.(md|markdown|mdx)$/i;

const todoScanSchema = z.object({ projectId: idSchema, add: z.boolean().optional() });
export type TodoScanInput = z.input<typeof todoScanSchema>;

/** The comment's text: closing delimiters and leading punctuation dropped, whitespace collapsed. */
function cleanText(raw: string): string {
  return raw
    .replace(/\s*(?:\*+\/|-->)\s*$/, "")
    .replace(/^[\s:—–-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function titleFor(kind: string, text: string, file: string): string {
  const title = text || `${kind} in ${file}`;
  return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title;
}

/** The TODO and FIXME comments in one file's text. */
export function findTodos(text: string, file: string): Omit<TodoComment, "item" | "created">[] {
  const out: Omit<TodoComment, "item" | "created">[] = [];
  const marker = MARKDOWN.test(file) ? MARKDOWN_MARKER : MARKER;
  text.split("\n").forEach((line, i) => {
    const m = marker.exec(line);
    if (!m) return;
    const kind = m[1] as "TODO" | "FIXME";
    const body = cleanText(m[2]!);
    out.push({ path: file, line: i + 1, kind, text: body, title: titleFor(kind, body, file), target: `${file}${lineSuffix({ start: i + 1, end: i + 1 })}` });
  });
  return out;
}

export function createTodoService(ctx: Ctx, items: ItemService, statuses: StatusService) {
  const { store } = ctx;
  const db = store.db;

  /** Text files under `root` in path order, skipping ignored, binary and oversized files and symlinks. */
  async function walk(root: string, ignored: IgnoreCheck, onFile: (rel: string, text: string) => boolean): Promise<{ files: number; truncated: boolean }> {
    let files = 0;
    const visit = async (rel: string): Promise<boolean> => {
      let entries;
      try {
        entries = readdirSync(path.join(root, rel), { withFileTypes: true });
      } catch {
        return true;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const e of entries) {
        const child = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name) || (await ignored(child, true))) continue;
          if (!(await visit(child))) return false;
          continue;
        }
        if (!e.isFile() || (await ignored(child, false))) continue;
        const abs = path.join(root, child);
        try {
          if (lstatSync(abs).size > MAX_TODO_FILE_BYTES) continue;
        } catch {
          continue;
        }
        let buf: Buffer;
        try {
          buf = readFileSync(abs);
        } catch {
          continue;
        }
        if (looksBinary(buf)) continue;
        if (++files > MAX_TODO_FILES) return false;
        if (!onFile(child, buf.toString("utf8"))) return false;
      }
      return true;
    };
    const complete = await visit("");
    return { files: Math.min(files, MAX_TODO_FILES), truncated: !complete };
  }

  /** The project's items with a file ref, by exact target and by title + path, for matching comments to items. */
  function tracked(projectId: string) {
    const byId = new Map(
      (db.prepare(`${ITEM_SELECT} WHERE i.project_id = ?`).all(projectId) as never[]).map((row) => {
        const item = toItem(row);
        return [item.id, item] as const;
      }),
    );
    const byTarget = new Map<string, Item[]>();
    const byTitlePath = new Map<string, Item[]>();
    const push = (map: Map<string, Item[]>, key: string, item: Item) => {
      const list = map.get(key) ?? [];
      if (!list.includes(item)) list.push(item);
      map.set(key, list);
    };
    const refs = db
      .prepare("SELECT r.item_id, r.target FROM refs r JOIN items i ON i.id = r.item_id WHERE i.project_id = ? AND r.type = 'file' ORDER BY r.created_at, r.id")
      .all(projectId) as { item_id: string; target: string }[];
    for (const ref of refs) {
      const item = byId.get(ref.item_id);
      if (!item) continue;
      push(byTarget, ref.target, item);
      let file = ref.target;
      try {
        file = splitFileTarget(ref.target).path;
      } catch {
        // a target stored before line ranges existed; its whole text is the path
      }
      push(byTitlePath, `${item.title}\u0000${file}`, item);
    }
    return { byTarget, byTitlePath };
  }

  /**
   * Lists the TODO and FIXME comments in the project's files (section 3, "TODO comments"). With
   * `add`, creates a backlog item for each comment no item tracks yet, titled from the comment with
   * a `path#L<line>` file ref; a second run creates nothing new.
   */
  async function scan(input: TodoScanInput): Promise<TodoScan> {
    const { projectId, add } = parse(todoScanSchema, input);
    const project = projectRow(store, projectId);
    if (project.no_repository === 1) return { todos: [], files: 0, created: 0, truncated: false };
    const found: TodoComment[] = [];
    let full = false;
    const { files, truncated: stopped } = await walk(project.path, await ignoreChecker(project.path), (rel, text) => {
      for (const todo of findTodos(text, rel)) {
        if (found.length >= MAX_TODOS) {
          full = true;
          return false;
        }
        found.push({ ...todo, item: null, created: false });
      }
      return true;
    });

    // Each item tracks at most one comment. Same ref and title first; then same title and path (the
    // comment moved, so another comment may now sit on the item's old line); then same ref (the item was retitled).
    const { byTarget, byTitlePath } = tracked(project.id);
    const claimed = new Set<string>();
    const claim = (todo: TodoComment, candidates: Item[] | undefined) => {
      if (todo.item) return;
      const item = candidates?.find((c) => !claimed.has(c.id));
      if (!item) return;
      claimed.add(item.id);
      todo.item = { id: item.id, key: item.key, title: item.title, status: item.status };
    };
    for (const todo of found) claim(todo, byTarget.get(todo.target)?.filter((i) => i.title === todo.title));
    for (const todo of found) claim(todo, byTitlePath.get(`${todo.title}\u0000${todo.path}`));
    for (const todo of found) claim(todo, byTarget.get(todo.target));

    let created = 0;
    const fresh = found.filter((t) => !t.item);
    if (add && fresh.length > 0) {
      const effective = statuses.forProject(project.id);
      const status = (effective.find((s) => s.kind === "backlog") ?? effective.find((s) => s.isDefault))?.key;
      for (let start = 0; start < fresh.length; start += CREATE_BATCH) {
        const batch = fresh.slice(start, start + CREATE_BATCH);
        const made = items.createMany({
          projectId: project.id,
          items: batch.map((t) => ({
            title: t.title,
            status,
            tags: [t.kind.toLowerCase()],
            details: `From a ${t.kind} comment at \`${t.target}\`.`,
            refs: [{ type: "file" as const, target: t.target }],
          })),
        });
        made.forEach((item, i) => {
          batch[i]!.item = { id: item.id, key: item.key, title: item.title, status: item.status };
          batch[i]!.created = true;
        });
        created += made.length;
      }
    }
    return { todos: found, files, created, truncated: stopped || full };
  }

  return { scan };
}

export type TodoService = ReturnType<typeof createTodoService>;
