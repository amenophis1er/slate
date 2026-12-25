import type { Overview, OverviewProject } from "../types.js";
import type { Ctx } from "./context.js";
import { type ProjectRow, type WorkspaceRow, toProject, toWorkspace } from "./rows.js";

interface StatsRow {
  project_id: string;
  backlog: number;
  active: number;
  review: number;
  done: number;
  blocked: number;
  next_id: string | null;
  next_title: string | null;
  last_activity: string | null;
}

/**
 * Per project, in one pass over items: counts by status kind, open blocked items, the latest item
 * change, and the item get_next would pick (active columns by position, then backlog, by board order, skipping blocked).
 * Statuses are the project's own, or its workspace's when it has none.
 */
const STATS_SQL = `
WITH eff AS (
  SELECT s.scope_id AS project_id, s.key, s.kind, s.position FROM statuses s WHERE s.scope_type = 'project'
  UNION ALL
  SELECT p.id, s.key, s.kind, s.position FROM projects p
  JOIN statuses s ON s.scope_type = 'workspace' AND s.scope_id = p.workspace_id
  WHERE NOT EXISTS (SELECT 1 FROM statuses o WHERE o.scope_type = 'project' AND o.scope_id = p.id)
),
blocked AS (
  SELECT DISTINCT l.to_id AS id FROM item_links l JOIN items b ON b.id = l.from_id
  WHERE l.kind = 'blocks' AND b.completed_at IS NULL
),
placed AS (
  SELECT i.project_id, i.id, i.title, i.sort_key, i.updated_at, e.kind, e.position, b.id IS NOT NULL AS is_blocked
  FROM items i
  JOIN eff e ON e.project_id = i.project_id AND e.key = i.status
  LEFT JOIN blocked b ON b.id = i.id
),
ranked AS (
  SELECT project_id, id, title,
    row_number() OVER (PARTITION BY project_id ORDER BY kind <> 'active', position, sort_key) AS rn
  FROM placed WHERE kind IN ('active', 'backlog') AND NOT is_blocked
)
SELECT p.project_id,
  sum(p.kind = 'backlog') AS backlog,
  sum(p.kind = 'active') AS active,
  sum(p.kind = 'review') AS review,
  sum(p.kind = 'done') AS done,
  sum(p.kind <> 'done' AND p.is_blocked) AS blocked,
  r.id AS next_id,
  r.title AS next_title,
  max(p.updated_at) AS last_activity
FROM placed p
LEFT JOIN ranked r ON r.project_id = p.project_id AND r.rn = 1
GROUP BY p.project_id`;

export function createOverviewService(ctx: Ctx) {
  const db = ctx.store.db;

  /** Every workspace with all of its projects (archived included, flagged) and their counts and next item. */
  return function overview(): Overview {
    const workspaces = db.prepare("SELECT * FROM workspaces ORDER BY name").all() as unknown as WorkspaceRow[];
    const projects = db.prepare("SELECT * FROM projects ORDER BY name").all() as unknown as ProjectRow[];
    const stats = new Map((db.prepare(STATS_SQL).all() as unknown as StatsRow[]).map((r) => [r.project_id, r]));
    const issues = new Map((db.prepare("SELECT project_id, count(*) AS n FROM issues WHERE state = 'open' GROUP BY project_id").all() as { project_id: string; n: number }[]).map((r) => [r.project_id, r.n]));
    const questions = new Map((db.prepare("SELECT project_id, count(*) AS n FROM messages WHERE kind = 'question' AND resolved_at IS NULL AND for_user = 1 GROUP BY project_id").all() as { project_id: string; n: number }[]).map((r) => [r.project_id, r.n]));
    const byWorkspace = new Map<string, OverviewProject[]>(workspaces.map((w) => [w.id, []]));
    for (const row of projects) {
      const s = stats.get(row.id);
      byWorkspace.get(row.workspace_id)?.push({
        ...toProject(row),
        counts: { backlog: s?.backlog ?? 0, active: s?.active ?? 0, review: s?.review ?? 0, done: s?.done ?? 0 },
        blocked: s?.blocked ?? 0,
        openIssues: issues.get(row.id) ?? 0,
        waitingQuestions: questions.get(row.id) ?? 0,
        next: s?.next_id ? { id: s.next_id, title: s.next_title! } : null,
        lastActivity: s?.last_activity && s.last_activity > row.updated_at ? s.last_activity : row.updated_at,
      });
    }
    return { workspaces: workspaces.map((w) => ({ ...toWorkspace(w), projects: byWorkspace.get(w.id)! })) };
  };
}
