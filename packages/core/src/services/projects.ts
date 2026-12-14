import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { ancestors, isInside, normalizePath } from "../paths.js";
import { keyTaken, setProjectKey, suggestKey } from "../keys.js";
import { idSchema, projectArchiveSchema, projectCreateSchema, projectListSchema, projectUpdateSchema } from "../schemas.js";
import type { ProjectArchiveInput, ProjectCreateInput, ProjectListInput, ProjectUpdateInput } from "../schemas.js";
import { currentBranch, keyFromBranch } from "../git.js";
import type { Context, Item, Project, ProjectDetail } from "../types.js";
import { type Ctx, parse } from "./context.js";
import {
  type ProjectRow,
  type WorkspaceRow,
  effectiveStatuses,
  hasOwnStatuses,
  itemRow,
  projectRow,
  toItem,
  toProject,
  toWorkspace,
  workspaceRow,
} from "./rows.js";
import { resolveInside } from "./refs.js";
import { requireDirectory } from "./workspaces.js";

/**
 * For a git worktree (a `.git` file), returns the main repository's working
 * directory. Stops at the first `.git` entry found walking up from `dir`.
 */
export function worktreeMainRepo(dir: string): string | null {
  for (const candidate of ancestors(dir)) {
    const gitPath = path.join(candidate, ".git");
    let stat;
    try {
      stat = lstatSync(gitPath);
    } catch {
      continue;
    }
    if (!stat.isFile()) return null;
    const match = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(gitPath, "utf8"));
    if (!match?.[1]) return null;
    const gitdir = path.resolve(candidate, match[1]);
    let common: string | null = null;
    const commondirFile = path.join(gitdir, "commondir");
    if (existsSync(commondirFile)) {
      common = path.resolve(gitdir, readFileSync(commondirFile, "utf8").trim());
    } else {
      const m = /^(.*)[/\\]worktrees[/\\][^/\\]+[/\\]?$/.exec(gitdir);
      if (m?.[1]) common = m[1];
    }
    if (!common) return null;
    return normalizePath(path.basename(common) === ".git" ? path.dirname(common) : common);
  }
  return null;
}

/** The top folder of the git repository (or worktree) holding `dir`, or null outside one. */
function gitTop(dir: string): string | null {
  for (const candidate of ancestors(dir)) if (existsSync(path.join(candidate, ".git"))) return normalizePath(candidate);
  return null;
}

export function createProjectService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  function get(id: string): ProjectDetail {
    const project = toProject(projectRow(store, parse(idSchema, id)));
    return { ...project, statuses: effectiveStatuses(store, project.id), inheritsStatuses: !hasOwnStatuses(store, project.id) };
  }

  function list(input: ProjectListInput = {}): Project[] {
    const { workspaceId, includeArchived } = parse(projectListSchema, input);
    const where: string[] = [];
    const params: string[] = [];
    if (workspaceId) {
      workspaceRow(store, workspaceId);
      where.push("workspace_id = ?");
      params.push(workspaceId);
    }
    if (!includeArchived) where.push("archived = 0");
    const sql = `SELECT * FROM projects ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY name`;
    return (db.prepare(sql).all(...params) as unknown as ProjectRow[]).map(toProject);
  }

  function uniqueName(workspaceId: string, name: string, exceptId?: string): string {
    const taken = new Set(
      (db.prepare("SELECT name FROM projects WHERE workspace_id = ? AND id IS NOT ?").all(workspaceId, exceptId ?? null) as { name: string }[]).map(
        (r) => r.name,
      ),
    );
    if (!taken.has(name)) return name;
    for (let n = 2; ; n++) if (!taken.has(`${name}-${n}`)) return `${name}-${n}`;
  }

  function workspaceContaining(p: string): WorkspaceRow | undefined {
    // The personal space's folder is slate's own: nothing the user registers lands in it.
    const all = db.prepare("SELECT * FROM workspaces").all() as unknown as WorkspaceRow[];
    return all.find((w) => w.personal !== 1 && isInside(p, w.root_path));
  }

  function create(input: ProjectCreateInput): ProjectDetail {
    const parsed = parse(projectCreateSchema, input);
    const projectPath = normalizePath(parsed.path);
    return store.tx(() => {
      const existing = db.prepare("SELECT id FROM projects WHERE path = ?").get(projectPath) as { id: string } | undefined;
      if (existing) return get(existing.id);
      requireDirectory(projectPath);
      const ws = parsed.workspaceId ? workspaceRow(store, parsed.workspaceId) : workspaceContaining(projectPath);
      if (!ws) throw new SlateError("containment", `${projectPath} is not inside any workspace; create a workspace for a parent directory first`);
      if (!isInside(projectPath, ws.root_path)) {
        throw new SlateError("containment", `${projectPath} is not inside workspace '${ws.name}' (${ws.root_path})`, { workspaceId: ws.id });
      }
      const id = ctx.newId();
      const now = ctx.now();
      db.prepare(
        "INSERT INTO projects (id, workspace_id, name, path, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, ws.id, uniqueName(ws.id, parsed.name), projectPath, parsed.description ?? null, now, now);
      setProjectKey(store, id, parsed.key ?? suggestKey(parsed.name, (k) => keyTaken(store, k)));
      ctx.emit("project.created", { workspaceId: ws.id, projectId: id, id });
      return get(id);
    });
  }

  /**
   * The new home of a project whose repository moved: an existing folder in the project's workspace, the top of
   * its git repository if it is in one, and no other project's. Refs, the roadmap file and artifacts are stored
   * relative to the project, so they follow it.
   */
  function movedPath(row: ProjectRow, to: string): string {
    if (row.personal === 1) throw invalid("the personal space's folder is slate's own and cannot be moved");
    requireDirectory(to);
    const ws = workspaceRow(store, row.workspace_id);
    if (!isInside(to, ws.root_path)) {
      // The workspace's own folder is gone too: it is the workspace that moved.
      const hint = existsSync(ws.root_path) ? "" : `; the workspace's folder is gone too: move the workspace (slate ws path ${JSON.stringify(ws.name)} <folder>)`;
      throw new SlateError("containment", `${to} is not inside workspace '${ws.name}' (${ws.root_path})${hint}`, { workspaceId: ws.id, path: to });
    }
    const top = gitTop(to);
    if (top && top !== to) throw invalid(`${to} is inside the git repository ${top}; give the repository's top folder`, { path: to, repository: top });
    const other = db.prepare("SELECT id, name FROM projects WHERE path = ? AND id != ?").get(to, row.id) as { id: string; name: string } | undefined;
    if (other) throw new SlateError("conflict", `${to} is already project '${other.name}'`, { path: to, projectId: other.id });
    return to;
  }

  function update(input: ProjectUpdateInput): ProjectDetail {
    const parsed = parse(projectUpdateSchema, input);
    return store.tx(() => {
      const row = projectRow(store, parsed.id);
      const sets: string[] = [];
      const params: (string | number | null)[] = [];
      if (parsed.name !== undefined && parsed.name !== row.name) {
        if (uniqueName(row.workspace_id, parsed.name, row.id) !== parsed.name) {
          throw invalid(`a project named '${parsed.name}' already exists in this workspace`);
        }
        sets.push("name = ?");
        params.push(parsed.name);
      }
      if (parsed.path !== undefined && normalizePath(parsed.path) !== row.path) {
        sets.push("path = ?");
        params.push(movedPath(row, normalizePath(parsed.path)));
      }
      if (parsed.key !== undefined && parsed.key !== row.key) {
        setProjectKey(store, row.id, parsed.key);
        sets.push("key = ?");
        params.push(parsed.key);
      }
      if (parsed.roadmapFile !== undefined && parsed.roadmapFile !== row.roadmap_file) {
        // Inside the project only; a new file starts with no record of what slate wrote.
        const file = parsed.roadmapFile === null ? null : path.relative(row.path, resolveInside(row.path, parsed.roadmapFile));
        sets.push("roadmap_file = ?", "roadmap_hash = ?");
        params.push(file, null);
      }
      if (parsed.archAuto !== undefined && parsed.archAuto !== (row.arch_auto === 1)) {
        // Turned on, it runs once for the current HEAD; the record of the last run starts over either way.
        sets.push("arch_auto = ?", "arch_head = NULL", "arch_at = NULL", "arch_state = NULL", "arch_error = NULL");
        params.push(parsed.archAuto ? 1 : 0);
      }
      if (parsed.artifactCdns !== undefined) {
        sets.push("artifact_cdns = ?");
        params.push(parsed.artifactCdns ? 1 : 0);
      }
      if (parsed.gitTransitions !== undefined) {
        sets.push("git_transitions = ?");
        params.push(parsed.gitTransitions ? 1 : 0);
      }
      if (parsed.description !== undefined) {
        sets.push("description = ?");
        params.push(parsed.description);
      }
      if (parsed.milestones !== undefined) {
        sets.push("milestones = ?");
        params.push(JSON.stringify(applyMilestones(row, parsed.milestones, parsed.remap ?? {})));
      }
      if (sets.length > 0) {
        db.prepare(`UPDATE projects SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...params, ctx.now(), row.id);
        ctx.emit("project.updated", { workspaceId: row.workspace_id, projectId: row.id, id: row.id });
      }
      return get(row.id);
    });
  }

  function applyMilestones(row: ProjectRow, next: string[], remap: Record<string, string | null>): string[] {
    if (new Set(next).size !== next.length) throw invalid("milestones must be unique");
    const result = [...next];
    const inUse = (
      db.prepare("SELECT milestone AS name, count(*) AS count FROM items WHERE project_id = ? AND milestone IS NOT NULL GROUP BY milestone").all(
        row.id,
      ) as { name: string; count: number }[]
    ).filter((r) => !next.includes(r.name));
    const unmapped = inUse.filter((r) => !(r.name in remap));
    if (unmapped.length > 0) {
      throw new SlateError(
        "milestone_in_use",
        `milestones still used by items: ${unmapped.map((r) => `${r.name} (${r.count})`).join(", ")}; pass remap to move them`,
        { milestones: unmapped },
      );
    }
    for (const { name } of inUse) {
      const target = remap[name] ?? null;
      if (target !== null && !result.includes(target)) result.push(target);
      const ids = db.prepare("SELECT id FROM items WHERE project_id = ? AND milestone = ?").all(row.id, name) as { id: string }[];
      const now = ctx.now();
      for (const { id } of ids) {
        const { revision } = db
          .prepare("UPDATE items SET milestone = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING revision")
          .get(target, now, id) as { revision: number };
        ctx.emit("item.updated", { workspaceId: row.workspace_id, projectId: row.id, id, revision });
      }
    }
    return result;
  }

  function archive(input: ProjectArchiveInput): ProjectDetail {
    const { id, archived } = parse(projectArchiveSchema, input);
    return store.tx(() => {
      const row = projectRow(store, id);
      if ((row.archived === 1) !== archived) {
        db.prepare("UPDATE projects SET archived = ?, updated_at = ? WHERE id = ?").run(archived ? 1 : 0, ctx.now(), id);
        ctx.emit("project.updated", { workspaceId: row.workspace_id, projectId: id, id });
      }
      return get(id);
    });
  }

  function remove(id: string): void {
    parse(idSchema, id);
    store.tx(() => {
      // `id` may be the project's key: everything below is by its id.
      const row = projectRow(store, id);
      db.prepare("DELETE FROM statuses WHERE scope_type = 'project' AND scope_id = ?").run(row.id);
      db.prepare("DELETE FROM projects WHERE id = ?").run(row.id);
      ctx.emit("project.deleted", { workspaceId: row.workspace_id, projectId: row.id, id: row.id });
    });
  }

  function projectAt(dir: string): ProjectRow | undefined {
    const stmt = db.prepare("SELECT * FROM projects WHERE path = ?");
    for (const candidate of ancestors(dir)) {
      const row = stmt.get(candidate) as ProjectRow | undefined;
      if (row) return row;
    }
    return undefined;
  }

  function workspaceAt(dir: string): WorkspaceRow | undefined {
    const stmt = db.prepare("SELECT * FROM workspaces WHERE root_path = ?");
    for (const candidate of ancestors(dir)) {
      const row = stmt.get(candidate) as WorkspaceRow | undefined;
      if (row) return row;
    }
    return undefined;
  }

  function resolve(cwd: string): Context {
    const dir = normalizePath(cwd);
    let project = projectAt(dir);
    const mainRepo = project ? null : worktreeMainRepo(dir);
    if (!project && mainRepo) project = projectAt(mainRepo);
    const branch = currentBranch(dir);
    if (project) {
      return { workspace: toWorkspace(workspaceRow(store, project.workspace_id)), project: toProject(project), branch, item: branchItem(project.id, branch) };
    }
    const ws = workspaceAt(dir) ?? (mainRepo ? workspaceAt(mainRepo) : undefined);
    return { workspace: ws ? toWorkspace(ws) : null, project: null, branch, item: null };
  }

  /** The project's item named by a `slate/<key>-…` branch, or null. */
  function branchItem(projectId: string, branch: string | null): Item | null {
    const key = keyFromBranch(branch);
    if (!key) return null;
    try {
      const row = itemRow(store, key);
      return row.project_id === projectId ? toItem(row) : null;
    } catch {
      return null;
    }
  }

  /** The project named by id, or resolved from cwd. Throws no_project / no_context when neither yields one. */
  function require(ref: { projectId?: string | undefined; cwd?: string | undefined }): ProjectDetail {
    if (ref.projectId) return get(ref.projectId);
    if (!ref.cwd) throw new SlateError("no_context", "no project_id given and no cwd to resolve one from");
    const context = resolve(ref.cwd);
    if (context.project) return get(context.project.id);
    if (context.workspace) {
      const projects = list({ workspaceId: context.workspace.id });
      throw new SlateError(
        "no_project",
        `${ref.cwd} is inside workspace '${context.workspace.name}' but not inside a registered project; register it with create_project or pass project_id`,
        {
          workspace: context.workspace,
          projects: projects.map((p) => ({ id: p.id, name: p.name, path: p.path })),
          suggestion: { tool: "create_project", path: normalizePath(ref.cwd), workspaceId: context.workspace.id },
        },
      );
    }
    throw new SlateError("no_context", `${ref.cwd} is not inside any registered workspace or project; pass explicit ids`);
  }

  return { list, get, create, update, archive, remove, resolve, require };
}

export type ProjectService = ReturnType<typeof createProjectService>;
