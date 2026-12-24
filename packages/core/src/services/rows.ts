import { existsSync } from "node:fs";
import { SlateError, notFound } from "../errors.js";
import type { IssueState, StatusKind } from "../schemas.js";
import { issueKey, itemKey, resolveItemId } from "../keys.js";
import type { Store } from "../store.js";
import { progressIn } from "./progress.js";
import type { ArchRunState, Claim, Item, ItemIssue, Project, Ref, Status, Workspace } from "../types.js";

export interface WorkspaceRow {
  id: string;
  name: string;
  root_path: string;
  personal: number;
  created_at: string;
  updated_at: string;
}

export interface ProjectRow {
  id: string;
  workspace_id: string;
  name: string;
  path: string;
  description: string | null;
  milestones: string;
  archived: number;
  personal: number;
  no_repository: number;
  created_at: string;
  updated_at: string;
  key: string | null;
  next_number: number;
  git_transitions: number;
  artifact_cdns: number;
  roadmap_file: string | null;
  roadmap_hash: string | null;
  roadmap_number: number | null;
  roadmap_links: string | null;
  arch_auto: number;
  arch_head: string | null;
  arch_at: string | null;
  arch_state: string | null;
  arch_error: string | null;
  pinned: number | null;
}

export interface StatusRow {
  key: string;
  label: string;
  position: number;
  kind: StatusKind;
  is_default: number;
}

export interface ItemRow {
  id: string;
  project_id: string;
  title: string;
  details: string | null;
  status: string;
  sort_key: string;
  milestone: string | null;
  priority: number;
  tags: string;
  revision: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  number: number | null;
  claimed_by: string | null;
  claimed_until: string | null;
  /** The project's key, joined in by ITEM_SELECT. */
  project_key?: string | null;
}

/** Item rows with their project's key, for `toItem`: `${ITEM_SELECT} WHERE …`. */
export const ITEM_SELECT = "SELECT i.*, p.key AS project_key FROM items i JOIN projects p ON p.id = i.project_id";

export interface RefRow {
  id: string;
  item_id: string;
  type: Ref["type"];
  target: string;
  label: string | null;
  created_at: string;
}

export function toWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    rootPath: row.root_path,
    personal: row.personal === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    missing: !existsSync(row.root_path),
  };
}

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    personal: row.personal === 1,
    noRepository: row.no_repository === 1,
    key: row.key,
    gitTransitions: row.git_transitions === 1,
    artifactCdns: row.artifact_cdns === 1,
    roadmapFile: row.roadmap_file,
    archAuto: row.arch_auto === 1,
    archRun: row.arch_head && row.arch_at && row.arch_state
      ? { state: row.arch_state as ArchRunState, head: row.arch_head, at: row.arch_at, reason: row.arch_error }
      : null,
    workspaceId: row.workspace_id,
    name: row.name,
    path: row.path,
    description: row.description,
    milestones: JSON.parse(row.milestones) as string[],
    archived: row.archived === 1,
    pinned: row.pinned,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // slate's own folder holds nothing the project needs: its absence is no repository gone missing.
    missing: row.no_repository !== 1 && !existsSync(row.path),
  };
}

export function toStatus(row: StatusRow): Status {
  return { key: row.key, label: row.label, position: row.position, kind: row.kind, isDefault: row.is_default === 1 };
}

export function toItem(row: ItemRow): Item {
  const checklist = progressIn(row.details);
  return {
    id: row.id,
    key: itemKey(row.project_key ?? null, row.number),
    projectId: row.project_id,
    title: row.title,
    details: row.details,
    status: row.status,
    sortKey: row.sort_key,
    milestone: row.milestone,
    priority: row.priority,
    tags: JSON.parse(row.tags) as string[],
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    claim: claimOf(row),
    ...(checklist && { checklist }),
  };
}

/** The row's claim, or null when there is none or it has expired. */
export function claimOf(row: Pick<ItemRow, "claimed_by" | "claimed_until">, now = new Date().toISOString()): Claim | null {
  return row.claimed_by && row.claimed_until && row.claimed_until > now ? { by: row.claimed_by, until: row.claimed_until } : null;
}

export function toRef(row: RefRow): Ref {
  return { id: row.id, itemId: row.item_id, type: row.type, target: row.target, label: row.label, createdAt: row.created_at };
}

export function workspaceRow(store: Store, id: string): WorkspaceRow {
  const row = store.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) as WorkspaceRow | undefined;
  if (!row) throw notFound("workspace", id);
  return row;
}

/** The project named by `ref`: its id, or its key (`SLT`, any case, current or old), which is how an address names it. */
export function projectRow(store: Store, ref: string): ProjectRow {
  let row = store.db.prepare("SELECT * FROM projects WHERE id = ?").get(ref) as ProjectRow | undefined;
  if (!row && /^[A-Za-z]{2,5}$/.test(ref)) {
    row = store.db.prepare("SELECT p.* FROM projects p JOIN project_keys k ON k.project_id = p.id WHERE k.key = ?").get(ref.toUpperCase()) as ProjectRow | undefined;
  }
  if (!row) throw notFound("project", ref);
  return row;
}

/** The item named by `ref`: its id or its key (see resolveItemId). */
export function itemRow(store: Store, ref: string): ItemRow {
  const id = resolveItemId(store, ref);
  const row = store.db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(id) as ItemRow | undefined;
  if (!row) throw notFound("item", id);
  return row;
}

export function refRow(store: Store, id: string): RefRow {
  const row = store.db.prepare("SELECT * FROM refs WHERE id = ?").get(id) as RefRow | undefined;
  if (!row) throw notFound("ref", id);
  return row;
}

export function hasOwnStatuses(store: Store, projectId: string): boolean {
  return store.db.prepare("SELECT 1 FROM statuses WHERE scope_type = 'project' AND scope_id = ? LIMIT 1").get(projectId) !== undefined;
}

export function scopeStatuses(store: Store, scopeType: "workspace" | "project", scopeId: string): Status[] {
  const rows = store.db
    .prepare("SELECT key, label, position, kind, is_default FROM statuses WHERE scope_type = ? AND scope_id = ? ORDER BY position")
    .all(scopeType, scopeId) as unknown as StatusRow[];
  return rows.map(toStatus);
}

export function effectiveStatuses(store: Store, projectId: string): Status[] {
  const own = scopeStatuses(store, "project", projectId);
  if (own.length > 0) return own;
  return scopeStatuses(store, "workspace", projectRow(store, projectId).workspace_id);
}

export function requireStatus(statuses: Status[], key: string): Status {
  const status = statuses.find((s) => s.key === key);
  if (!status) {
    throw new SlateError("invalid_argument", `unknown status '${key}'`, { valid: statuses.map((s) => s.key) });
  }
  return status;
}

export function isBlocked(store: Store, itemId: string): boolean {
  return (
    store.db
      .prepare(
        `SELECT 1 FROM item_links l JOIN items b ON b.id = l.from_id
         WHERE l.to_id = ? AND l.kind = 'blocks' AND b.completed_at IS NULL LIMIT 1`,
      )
      .get(itemId) !== undefined
  );
}

/** The issues that name the item (see ItemDetail.issues), oldest first. */
export function itemIssues(store: Store, itemId: string): ItemIssue[] {
  const rows = store.db
    .prepare("SELECT s.id, s.number, s.state, s.reporter, s.count, s.last_seen_at, p.key FROM issues s JOIN projects p ON p.id = s.project_id WHERE s.item_id = ? ORDER BY s.created_at, s.number")
    .all(itemId) as { id: string; number: number; state: IssueState; reporter: string; count: number; last_seen_at: string; key: string | null }[];
  return rows.map((r) => ({ id: r.id, key: issueKey(r.key, r.number), state: r.state, reporter: r.reporter, count: r.count, lastSeenAt: r.last_seen_at }));
}
