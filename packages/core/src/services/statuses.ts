import { generateNKeysBetween } from "fractional-indexing";
import { RoadboardError, invalid } from "../errors.js";
import { idSchema, setStatusesSchema } from "../schemas.js";
import type { SetStatusesInput } from "../schemas.js";
import type { Status } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { effectiveStatuses, projectRow, scopeStatuses, workspaceRow } from "./rows.js";

interface AffectedItem {
  id: string;
  project_id: string;
  status: string;
  sort_key: string;
  completed_at: string | null;
}

export function createStatusService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  function forProject(projectId: string): Status[] {
    projectRow(store, parse(idSchema, projectId));
    return effectiveStatuses(store, projectId);
  }

  function setForScope(input: SetStatusesInput): Status[] {
    const { scope, statuses, remap = {} } = parse(setStatusesSchema, input);
    const next: Status[] = statuses
      .map((s, i) => ({ key: s.key, label: s.label, kind: s.kind, position: s.position ?? i, isDefault: s.isDefault ?? false }))
      .sort((a, b) => a.position - b.position);

    if (next.length === 0 && scope.type === "workspace") throw invalid("a workspace needs at least one status");
    if (next.length > 0) {
      if (new Set(next.map((s) => s.key)).size !== next.length) throw invalid("status keys must be unique");
      if (new Set(next.map((s) => s.position)).size !== next.length) throw invalid("status positions must be unique");
      const defaults = next.filter((s) => s.isDefault).length;
      if (defaults !== 1) throw invalid(`exactly one status must be the default (got ${defaults})`);
    }

    return store.tx(() => {
      let workspaceId: string;
      let affected: string[];
      let effective: Status[];
      if (scope.type === "project") {
        const project = projectRow(store, scope.id);
        workspaceId = project.workspace_id;
        affected = [project.id];
        effective = next.length > 0 ? next : scopeStatuses(store, "workspace", workspaceId);
      } else {
        workspaceId = workspaceRow(store, scope.id).id;
        affected = (
          db
            .prepare(
              `SELECT id FROM projects p WHERE workspace_id = ?
               AND NOT EXISTS (SELECT 1 FROM statuses s WHERE s.scope_type = 'project' AND s.scope_id = p.id)`,
            )
            .all(workspaceId) as { id: string }[]
        ).map((r) => r.id);
        effective = next;
      }

      const byKey = new Map(effective.map((s) => [s.key, s]));
      const oldPosition = new Map<string, Map<string, number>>(
        affected.map((pid) => [pid, new Map(effectiveStatuses(store, pid).map((s) => [s.key, s.position]))]),
      );
      const items = affected.flatMap(
        (pid) =>
          db
            .prepare("SELECT id, project_id, status, sort_key, completed_at FROM items WHERE project_id = ? ORDER BY sort_key")
            .all(pid) as unknown as AffectedItem[],
      );

      const strandedCounts = new Map<string, number>();
      for (const item of items) {
        if (!byKey.has(item.status)) strandedCounts.set(item.status, (strandedCounts.get(item.status) ?? 0) + 1);
      }
      const unmapped = [...strandedCounts].filter(([key]) => !(key in remap)).map(([key, count]) => ({ key, count }));
      if (unmapped.length > 0) {
        throw new RoadboardError(
          "status_in_use",
          `statuses still used by items: ${unmapped.map((s) => `${s.key} (${s.count})`).join(", ")}; pass remap to move them`,
          { stranded: unmapped },
        );
      }
      for (const key of strandedCounts.keys()) {
        const target = remap[key];
        if (target === undefined || !byKey.has(target)) throw invalid(`remap target '${target}' for '${key}' is not in the new status list`);
      }

      db.prepare("DELETE FROM statuses WHERE scope_type = ? AND scope_id = ?").run(scope.type, scope.id);
      const insert = db.prepare(
        "INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const s of next) insert.run(ctx.newId(), scope.type, scope.id, s.key, s.label, s.position, s.kind, s.isDefault ? 1 : 0);

      const now = ctx.now();
      const update = db.prepare(
        "UPDATE items SET status = ?, sort_key = ?, completed_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision",
      );
      const setCompleted = db.prepare("UPDATE items SET completed_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision");
      for (const pid of affected) {
        const positions = oldPosition.get(pid)!;
        const mine = items.filter((i) => i.project_id === pid);
        const stranded = mine
          .filter((i) => !byKey.has(i.status))
          .sort((a, b) => (positions.get(a.status) ?? 0) - (positions.get(b.status) ?? 0) || (a.sort_key < b.sort_key ? -1 : 1));
        const byTarget = new Map<string, AffectedItem[]>();
        for (const item of stranded) {
          const target = remap[item.status]!;
          byTarget.set(target, [...(byTarget.get(target) ?? []), item]);
        }
        for (const [target, group] of byTarget) {
          const last = db
            .prepare("SELECT max(sort_key) AS k FROM items WHERE project_id = ? AND status = ?")
            .get(pid, target) as { k: string | null };
          const keys = generateNKeysBetween(last.k, null, group.length);
          const done = byKey.get(target)!.kind === "done";
          group.forEach((item, i) => {
            const completedAt = done ? (item.completed_at ?? now) : null;
            const { revision } = update.get(target, keys[i]!, completedAt, now, item.id) as { revision: number };
            ctx.emit("item.moved", { workspaceId, projectId: pid, id: item.id, revision });
          });
        }
        // Keep completed_at consistent for items whose column kept its key but changed kind.
        for (const item of mine) {
          const status = byKey.get(item.status);
          if (!status) continue;
          const done = status.kind === "done";
          if (done === (item.completed_at !== null)) continue;
          const { revision } = setCompleted.get(done ? now : null, now, item.id) as { revision: number };
          ctx.emit("item.updated", { workspaceId, projectId: pid, id: item.id, revision });
        }
      }

      ctx.emit("statuses.changed", {
        workspaceId,
        ...(scope.type === "project" ? { projectId: scope.id } : {}),
        id: scope.id,
      });
      return scope.type === "project" ? effectiveStatuses(store, scope.id) : scopeStatuses(store, "workspace", scope.id);
    });
  }

  function forWorkspace(workspaceId: string): Status[] {
    workspaceRow(store, parse(idSchema, workspaceId));
    return scopeStatuses(store, "workspace", workspaceId);
  }

  return { forProject, forWorkspace, setForScope };
}

export type StatusService = ReturnType<typeof createStatusService>;
