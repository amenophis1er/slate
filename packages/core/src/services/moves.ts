import { AsyncLocalStorage } from "node:async_hooks";
import { clientName } from "../client-name.js";
import { idSchema, projectMovesSchema } from "../schemas.js";
import type { ProjectMovesOptions, StatusKind } from "../schemas.js";
import type { ItemMove, Mover, Status } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { itemRow, projectRow } from "./rows.js";

interface MoveRow {
  item_id: string;
  project_id: string;
  from_key: string | null;
  from_label: string | null;
  from_kind: StatusKind | null;
  to_key: string;
  to_label: string;
  to_kind: StatusKind;
  moved_by: Mover | null;
  client: string | null;
  at: string;
}

const mover = new AsyncLocalStorage<{ by: Mover; client: string | null }>();

/**
 * Runs fn, and what it awaits, with the moves it makes recorded as `by`. Said once where a caller comes in (the MCP
 * server, the page's requests), so no operation has to pass it on. Outside of it a move's `by` is null: not known.
 * `client` is the name the calling program gives itself, as it came: a claim, not proof.
 */
export function movedBy<T>(by: Mover, fn: () => T, client?: unknown): T {
  return mover.run({ by, client: clientName(client) }, fn);
}

/** Who is calling, as the innermost `movedBy` said; undefined when nobody did. */
export const caller = () => mover.getStore();

/**
 * Records that an item changed column, or with `from` null that it was made in one. Call it in the transaction of the
 * write itself: only items.ts does, in the two places that write an item's status.
 */
export function recordMove(ctx: Ctx, item: { id: string; projectId: string }, from: Pick<Status, "key"> & Partial<Status> | null, to: Status, at: string): void {
  const who = mover.getStore();
  ctx.store.db
    .prepare(
      `INSERT INTO item_moves (item_id, project_id, from_key, from_label, from_kind, to_key, to_label, to_kind, moved_by, client, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(item.id, item.projectId, from?.key ?? null, from?.label ?? null, from?.kind ?? null, to.key, to.label, to.kind, who?.by ?? null, who?.client ?? null, at);
}

function toMove(row: MoveRow): ItemMove {
  return {
    itemId: row.item_id,
    projectId: row.project_id,
    from: row.from_key === null ? null : { key: row.from_key, label: row.from_label, kind: row.from_kind },
    to: { key: row.to_key, label: row.to_label, kind: row.to_kind },
    by: row.moved_by,
    client: row.client,
    at: row.at,
  };
}

export function createMoveService(ctx: Ctx) {
  const { store } = ctx;

  // In the order they were made, by id: a clock that was set back would shuffle them by time.

  /** An item's moves, oldest first. Empty for one made before moves were recorded that has not moved since. */
  function forItem(id: string): ItemMove[] {
    const item = itemRow(store, parse(idSchema, id));
    return (store.db.prepare("SELECT * FROM item_moves WHERE item_id = ? ORDER BY id").all(item.id) as unknown as MoveRow[]).map(toMove);
  }

  /** The moves of a project's items, oldest first, from `since` up to but not including `until`. */
  function forProject(projectId: string, options: ProjectMovesOptions = {}): ItemMove[] {
    const { since, until } = parse(projectMovesSchema, { projectId, ...options });
    const project = projectRow(store, projectId);
    const where = ["project_id = ?"];
    const params = [project.id];
    if (since !== undefined) {
      where.push("at >= ?");
      params.push(since);
    }
    if (until !== undefined) {
      where.push("at < ?");
      params.push(until);
    }
    return (store.db.prepare(`SELECT * FROM item_moves WHERE ${where.join(" AND ")} ORDER BY id`).all(...params) as unknown as MoveRow[]).map(toMove);
  }

  return { forItem, forProject };
}

export type MoveService = ReturnType<typeof createMoveService>;
