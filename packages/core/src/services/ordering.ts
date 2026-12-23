import { SlateError, invalid } from "../errors.js";
import { resolveItemId } from "../keys.js";
import type { Placement } from "../schemas.js";
import { type Ctx, isUniqueViolation } from "./context.js";

export type Place = { position: "top" | "bottom" } | { after: string } | { before: string };

/** Validates that at most one placement argument is set. Returns null when none is. */
export function toPlace(placement: Placement | undefined): Place | null {
  if (!placement) return null;
  const given = (["position", "after", "before"] as const).filter((k) => placement[k] !== undefined);
  if (given.length > 1) throw invalid(`pass only one of position, after, before (got ${given.join(", ")})`);
  if (placement.position) return { position: placement.position };
  if (placement.after) return { after: placement.after };
  if (placement.before) return { before: placement.before };
  return null;
}

interface KeyRow {
  id: string;
  sort_key: string;
}

/** The item an anchor names: by id, key, or number in the destination project. Null when there is none. */
function anchorRow(ctx: Ctx, projectId: string, ref: string): (KeyRow & { project_id: string; status: string }) | null {
  let id: string;
  try {
    id = resolveItemId(ctx.store, ref, projectId);
  } catch (err) {
    if (err instanceof SlateError && err.code === "not_found") return null;
    throw err;
  }
  return ctx.store.db.prepare("SELECT id, project_id, status, sort_key FROM items WHERE id = ?").get(id) as unknown as KeyRow & { project_id: string; status: string };
}

/**
 * Computes a sort key for `place` within the (project, status) column, ignoring `excludeId` (the item being moved).
 * Anchors are resolved here so that every way of placing an item takes the same references.
 */
export function keyFor(ctx: Ctx, projectId: string, status: string, place: Place, excludeId: string | null): string {
  const db = ctx.store.db;
  const edge = (dir: "ASC" | "DESC") =>
    (
      db
        .prepare(`SELECT sort_key FROM items WHERE project_id = ? AND status = ? AND id IS NOT ? ORDER BY sort_key ${dir} LIMIT 1`)
        .get(projectId, status, excludeId) as { sort_key: string } | undefined
    )?.sort_key ?? null;

  if ("position" in place) {
    return place.position === "top" ? ctx.generateKey(null, edge("ASC")) : ctx.generateKey(edge("DESC"), null);
  }
  const ref = "after" in place ? place.after : place.before;
  const anchor = anchorRow(ctx, projectId, ref);
  if (!anchor || anchor.id === excludeId || anchor.project_id !== projectId || anchor.status !== status) {
    throw new SlateError("invalid_anchor", `anchor ${ref} is not an item in the destination column '${status}'`, {
      anchor: ref,
      status,
    });
  }
  if ("after" in place) {
    const next = db
      .prepare("SELECT sort_key FROM items WHERE project_id = ? AND status = ? AND id IS NOT ? AND sort_key > ? ORDER BY sort_key LIMIT 1")
      .get(projectId, status, excludeId, anchor.sort_key) as { sort_key: string } | undefined;
    return ctx.generateKey(anchor.sort_key, next?.sort_key ?? null);
  }
  const prev = db
    .prepare("SELECT sort_key FROM items WHERE project_id = ? AND status = ? AND id IS NOT ? AND sort_key < ? ORDER BY sort_key DESC LIMIT 1")
    .get(projectId, status, excludeId, anchor.sort_key) as { sort_key: string } | undefined;
  return ctx.generateKey(prev?.sort_key ?? null, anchor.sort_key);
}

/**
 * Writes with a computed key. A unique violation on (project_id, status, sort_key)
 * means the key was taken between compute and write; retry once with a fresh key.
 */
export function writeWithKey(ctx: Ctx, projectId: string, status: string, compute: () => string, write: (key: string) => void): void {
  const first = compute();
  try {
    write(first);
    return;
  } catch (err) {
    if (!isUniqueViolation(err, "items.sort_key")) throw err;
  }
  let fresh = compute();
  if (fresh === first) {
    const next = ctx.store.db
      .prepare("SELECT sort_key FROM items WHERE project_id = ? AND status = ? AND sort_key > ? ORDER BY sort_key LIMIT 1")
      .get(projectId, status, first) as { sort_key: string } | undefined;
    fresh = ctx.generateKey(first, next?.sort_key ?? null);
  }
  write(fresh);
}
