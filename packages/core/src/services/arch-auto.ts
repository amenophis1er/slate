import { existsSync } from "node:fs";
import { headCommit } from "../git.js";
import { idSchema } from "../schemas.js";
import type { ArchRunState } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { projectRow } from "./rows.js";

/** What a run of the generator came to, as the server records it. */
export interface ArchRunResult {
  state: ArchRunState;
  reason: string | null;
}

/**
 * The record of the opt-in architecture views (`projects.arch_auto`): which projects keep them, which of those have a HEAD
 * the last run was not for, and what the last run came to. The server runs the generator (off its event loop); this only
 * keeps the record. Nothing here writes to the repository.
 */
export function createArchAutoService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  /** Projects that keep their architecture views current (not archived). */
  function enabled(): string[] {
    return (db.prepare("SELECT id FROM projects WHERE arch_auto = 1 AND archived = 0 ORDER BY name").all() as { id: string }[]).map((r) => r.id);
  }

  /** The HEAD to run for when the last run was for another one (or there was none); null when nothing is due or off. */
  async function due(projectId: string): Promise<string | null> {
    const row = projectRow(store, parse(idSchema, projectId));
    if (row.arch_auto !== 1 || row.archived === 1 || !existsSync(row.path)) return null;
    const head = await headCommit(row.path);
    return head && head !== row.arch_head ? head : null;
  }

  /**
   * Records a run for `head`; ignored when the flag was turned off (or off and on) since the run began, so a stale run never
   * lands on a fresh record. Publishes project.updated so the settings show it.
   */
  function record(projectId: string, head: string, result: ArchRunResult, since: string | null): boolean {
    const row = projectRow(store, parse(idSchema, projectId));
    if (row.arch_auto !== 1 || row.arch_head !== since) return false;
    db.prepare("UPDATE projects SET arch_head = ?, arch_at = ?, arch_state = ?, arch_error = ? WHERE id = ?").run(head, ctx.now(), result.state, result.reason, projectId);
    ctx.emit("project.updated", { workspaceId: row.workspace_id, projectId, id: projectId });
    return true;
  }

  /** The HEAD the last run was for (pass it back to `record` as `since`). */
  function lastHead(projectId: string): string | null {
    return projectRow(store, parse(idSchema, projectId)).arch_head;
  }

  return { enabled, due, record, lastHead };
}

export type ArchAutoService = ReturnType<typeof createArchAutoService>;
