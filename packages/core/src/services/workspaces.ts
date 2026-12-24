import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { isInside, normalizePath } from "../paths.js";
import { idSchema, workspaceCreateSchema, workspaceUpdateSchema } from "../schemas.js";
import type { WorkspaceCreateInput, WorkspaceUpdateInput } from "../schemas.js";
import type { ScanCandidate, Workspace, WorkspaceWithCounts } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { renumberPins } from "./pins.js";
import { dropManagedFolder } from "./managed.js";
import { type WorkspaceRow, toWorkspace, workspaceRow } from "./rows.js";

export const DEFAULT_STATUSES = [
  { key: "backlog", label: "Backlog", kind: "backlog", isDefault: true },
  { key: "planned", label: "Planned", kind: "backlog", isDefault: false },
  { key: "in_motion", label: "In motion", kind: "active", isDefault: false },
  { key: "to_test", label: "To test", kind: "review", isDefault: false },
  { key: "done", label: "Done", kind: "done", isDefault: false },
] as const;

const SCAN_DEPTH = 3;

export function requireDirectory(p: string): void {
  let isDir = false;
  try {
    isDir = statSync(p).isDirectory();
  } catch {
    throw invalid(`path does not exist: ${p}`, { path: p });
  }
  if (!isDir) throw invalid(`path is not a directory: ${p}`, { path: p });
}

export function createWorkspaceService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  function get(id: string): Workspace {
    return toWorkspace(workspaceRow(store, parse(idSchema, id)));
  }

  function list(): WorkspaceWithCounts[] {
    const rows = db
      .prepare(
        `SELECT w.*, (SELECT count(*) FROM projects p WHERE p.workspace_id = w.id AND p.archived = 0) AS project_count
         FROM workspaces w ORDER BY w.name`,
      )
      .all() as unknown as (WorkspaceRow & { project_count: number })[];
    return rows.map((r) => ({ ...toWorkspace(r), projectCount: r.project_count }));
  }

  /** A root no other workspace uses or overlaps (the personal space aside: a workspace of the user's may contain it). */
  function requireFreeRoot(root: string, exceptId?: string): void {
    const all = db.prepare("SELECT * FROM workspaces WHERE id IS NOT ?").all(exceptId ?? null) as unknown as WorkspaceRow[];
    for (const other of all) {
      if (other.personal === 1) continue;
      if (other.root_path === root) throw invalid(`a workspace already uses ${root}`, { workspaceId: other.id });
      if (isInside(root, other.root_path) || isInside(other.root_path, root)) {
        throw new SlateError("containment", `workspaces may not nest: ${root} overlaps workspace '${other.name}' (${other.root_path})`, {
          workspaceId: other.id,
        });
      }
    }
  }

  function create(input: WorkspaceCreateInput): Workspace {
    const { name, rootPath } = parse(workspaceCreateSchema, input);
    const root = normalizePath(rootPath);
    requireDirectory(root);
    return store.tx(() => {
      if (db.prepare("SELECT id FROM workspaces WHERE name = ?").get(name)) throw invalid(`workspace '${name}' already exists`);
      requireFreeRoot(root);
      const id = ctx.newId();
      const now = ctx.now();
      db.prepare("INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, name, root, now, now);
      const insert = db.prepare(
        "INSERT INTO statuses (id, scope_type, scope_id, key, label, position, kind, is_default) VALUES (?, 'workspace', ?, ?, ?, ?, ?, ?)",
      );
      DEFAULT_STATUSES.forEach((s, position) => insert.run(ctx.newId(), id, s.key, s.label, position, s.kind, s.isDefault ? 1 : 0));
      ctx.emit("workspace.created", { workspaceId: id, id });
      return get(id);
    });
  }

  function update(input: WorkspaceUpdateInput): Workspace {
    const { id, name, rootPath } = parse(workspaceUpdateSchema, input);
    return store.tx(() => {
      const row = workspaceRow(store, id);
      const root = rootPath === undefined ? null : normalizePath(rootPath);
      if (root !== null && root !== row.root_path) {
        if (row.personal === 1) throw invalid("the personal space's folder is slate's own and cannot be moved");
        requireDirectory(root);
        requireFreeRoot(root, row.id);
        // Its projects keep their place inside it: <old root>/a/b becomes <new root>/a/b. One without a repository has
        // its folder in slate's own, which does not move.
        const projects = db.prepare("SELECT id, path FROM projects WHERE workspace_id = ? AND no_repository = 0").all(id) as { id: string; path: string }[];
        const now = ctx.now();
        const move = db.prepare("UPDATE projects SET path = ?, updated_at = ? WHERE id = ?");
        const moved = projects.map((p) => ({ id: p.id, path: path.join(root, path.relative(row.root_path, p.path)) }));
        for (const p of moved) {
          const other = db.prepare("SELECT name FROM projects WHERE path = ? AND workspace_id != ?").get(p.path, id) as { name: string } | undefined;
          if (other) throw new SlateError("conflict", `${p.path} is already project '${other.name}'`, { path: p.path });
        }
        // Two passes, so a project moving onto another's old path never collides with the unique index midway.
        for (const p of moved) move.run(`${p.path}\0moving`, now, p.id);
        for (const p of moved) move.run(p.path, now, p.id);
        db.prepare("UPDATE workspaces SET root_path = ?, updated_at = ? WHERE id = ?").run(root, now, id);
        ctx.emit("workspace.updated", { workspaceId: id, id });
        for (const p of moved) ctx.emit("project.updated", { workspaceId: id, projectId: p.id, id: p.id });
      }
      if (name !== undefined && name !== row.name) {
        const clash = db.prepare("SELECT id FROM workspaces WHERE name = ?").get(name);
        if (clash) throw invalid(`workspace '${name}' already exists`);
        db.prepare("UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?").run(name, ctx.now(), id);
        ctx.emit("workspace.updated", { workspaceId: id, id });
      }
      return get(id);
    });
  }

  /** Returns the folders slate kept for its projects without a repository that stay because there are files in them. */
  function remove(id: string): string[] {
    parse(idSchema, id);
    const managed = store.tx(() => {
      workspaceRow(store, id);
      const own = db.prepare("SELECT path FROM projects WHERE workspace_id = ? AND no_repository = 1").all(id) as { path: string }[];
      db.prepare("DELETE FROM statuses WHERE scope_type = 'project' AND scope_id IN (SELECT id FROM projects WHERE workspace_id = ?)").run(id);
      db.prepare("DELETE FROM statuses WHERE scope_type = 'workspace' AND scope_id = ?").run(id);
      db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
      renumberPins(store);
      ctx.emit("workspace.deleted", { workspaceId: id, id });
      return own;
    });
    return managed.map((p) => dropManagedFolder(p.path)).filter((p) => p !== null);
  }

  function scan(id: string): ScanCandidate[] {
    const ws = get(id);
    const registered = new Set(
      (db.prepare("SELECT path FROM projects").all() as { path: string }[]).map((r) => r.path),
    );
    const found: string[] = [];
    const managed = normalizePath(ctx.managedRoot);
    const walk = (dir: string, depth: number) => {
      // A workspace may hold $SLATE_HOME: what is in slate's own folders is no repository to register.
      if (dir === managed) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      if (entries.some((e) => e.name === ".git" && (e.isDirectory() || e.isFile()))) found.push(dir);
      if (depth >= SCAN_DEPTH) return;
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
        walk(path.join(dir, e.name), depth + 1);
      }
    };
    walk(ws.rootPath, 0);
    return found.sort().map((p) => ({ path: p, name: path.basename(p), registered: registered.has(p) }));
  }

  return { list, get, create, update, remove, scan };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
