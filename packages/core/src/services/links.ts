import { SlateError, invalid, notFound } from "../errors.js";
import { linkSchema } from "../schemas.js";
import type { LinkInput } from "../schemas.js";
import type { ItemLinks, Link, LinkedItem } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { itemKey, resolveItemId } from "../keys.js";
import { itemRow, projectRow } from "./rows.js";

export function createLinkService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  function endpoints(fromId: string, toId: string) {
    const from = projectRow(store, itemRow(store, fromId).project_id);
    const to = projectRow(store, itemRow(store, toId).project_id);
    return { from, to };
  }

  function canonical(input: { fromId: string; toId: string; kind: Link["kind"] }) {
    if (input.kind === "relates" && input.fromId > input.toId) return { ...input, fromId: input.toId, toId: input.fromId };
    return input;
  }

  function reaches(start: string, goal: string): boolean {
    const next = db.prepare("SELECT to_id FROM item_links WHERE from_id = ? AND kind = 'blocks'");
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === goal) return true;
      for (const { to_id } of next.all(current) as { to_id: string }[]) {
        if (!seen.has(to_id)) {
          seen.add(to_id);
          queue.push(to_id);
        }
      }
    }
    return false;
  }

  function emitBoth(type: "link.added" | "link.removed", link: { fromId: string; toId: string }, projects: ReturnType<typeof endpoints>) {
    ctx.emit(type, { workspaceId: projects.from.workspace_id, projectId: projects.from.id, id: link.toId });
    if (projects.to.id !== projects.from.id) {
      ctx.emit(type, { workspaceId: projects.to.workspace_id, projectId: projects.to.id, id: link.fromId });
    }
  }

  /** The link with both ends as ids, whether they were given as ids or keys. */
  function byId(input: LinkInput) {
    const parsed = parse(linkSchema, input);
    return { ...parsed, fromId: resolveItemId(store, parsed.fromId), toId: resolveItemId(store, parsed.toId) };
  }

  function add(input: LinkInput): Link {
    const parsed = byId(input);
    if (parsed.fromId === parsed.toId) throw invalid("an item cannot link to itself");
    const link = canonical(parsed);
    return store.tx(() => {
      const projects = endpoints(link.fromId, link.toId);
      if (projects.from.workspace_id !== projects.to.workspace_id) throw invalid("linked items must be in the same workspace");
      if (link.kind === "blocks" && reaches(link.toId, link.fromId)) {
        const name = (id: string, projectKey: string | null) => {
          const item = itemRow(store, id);
          return `${itemKey(projectKey, item.number) ?? id} '${item.title}'`;
        };
        const [from, to] = [name(link.fromId, projects.from.key), name(link.toId, projects.to.key)];
        throw new SlateError("link_cycle", `${from} blocking ${to} would create a cycle: ${to} already blocks ${from}, directly or through others`, link);
      }
      const inserted = db
        .prepare("INSERT OR IGNORE INTO item_links (from_id, to_id, kind, created_at) VALUES (?, ?, ?, ?)")
        .run(link.fromId, link.toId, link.kind, ctx.now());
      if (inserted.changes > 0) emitBoth("link.added", link, projects);
      return db
        .prepare("SELECT from_id AS fromId, to_id AS toId, kind, created_at AS createdAt FROM item_links WHERE from_id = ? AND to_id = ? AND kind = ?")
        .get(link.fromId, link.toId, link.kind) as unknown as Link;
    });
  }

  function remove(input: LinkInput): void {
    const link = canonical(byId(input));
    store.tx(() => {
      const projects = endpoints(link.fromId, link.toId);
      const result = db.prepare("DELETE FROM item_links WHERE from_id = ? AND to_id = ? AND kind = ?").run(link.fromId, link.toId, link.kind);
      if (result.changes === 0) throw notFound("link", `${link.fromId} -${link.kind}-> ${link.toId}`);
      emitBoth("link.removed", link, projects);
    });
  }

  function forItem(itemId: string): ItemLinks {
    const rows = db
      .prepare(
        `SELECT l.kind, l.from_id, l.to_id, i.id, i.project_id, i.title, i.status, i.completed_at, i.number, p.key AS project_key
         FROM item_links l JOIN items i ON i.id = CASE WHEN l.from_id = ? THEN l.to_id ELSE l.from_id END
         JOIN projects p ON p.id = i.project_id
         WHERE l.from_id = ? OR l.to_id = ? ORDER BY l.created_at, i.id`,
      )
      .all(itemId, itemId, itemId) as {
      kind: Link["kind"];
      from_id: string;
      to_id: string;
      id: string;
      project_id: string;
      title: string;
      status: string;
      completed_at: string | null;
      number: number | null;
      project_key: string | null;
    }[];
    const links: ItemLinks = { blockedBy: [], blocks: [], relates: [] };
    for (const r of rows) {
      const other: LinkedItem = {
        id: r.id,
        key: itemKey(r.project_key, r.number),
        projectId: r.project_id,
        title: r.title,
        status: r.status,
        done: r.completed_at !== null,
      };
      if (r.kind === "relates") links.relates.push(other);
      else if (r.to_id === itemId) links.blockedBy.push(other);
      else links.blocks.push(other);
    }
    return links;
  }

  return { add, remove, forItem };
}

export type LinkService = ReturnType<typeof createLinkService>;
