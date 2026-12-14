import path from "node:path";
import type { Board, Context, ImportResult, ItemCommit, ItemDetail, NextResult, Project, ProjectDetail, ScanCandidate, Status, TodoComment, TodoScan, Workspace, WorkspaceWithCounts } from "@slate/core";
import { type Runner, run } from "./run.js";
import { ApiError, api, apiText } from "./http.js";
import { health } from "./local.js";
import { withSnapshot } from "./readonly.js";

// Thin clients over the REST API. Only `export` reads the database directly, and only when no server answers.

const q = encodeURIComponent;

function byNameOrId<T extends { id: string; name: string }>(list: T[], key: string, kind: string): T {
  const exact = list.find((x) => x.id === key);
  if (exact) return exact;
  const named = list.filter((x) => x.name.toLowerCase() === key.toLowerCase());
  if (named.length === 1) return named[0]!;
  if (named.length > 1) throw new Error(`${named.length} ${kind}s are named '${key}'; use the id (${named.map((x) => x.id).join(", ")})`);
  throw new Error(`no ${kind} named '${key}'`);
}

async function contextProject(port: number, cwd: string): Promise<Project> {
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`);
  if (!ctx.project) throw new Error(`${cwd} is not inside a registered project`);
  return ctx.project;
}

/** Points a project (by key, name or id) at the folder its repository moved to. */
export async function projectPath(port: number, key: string, dir: string): Promise<string[]> {
  const list = await api<Project[]>(port, "GET", "/projects?includeArchived=true");
  const byKey = list.find((p) => p.key?.toLowerCase() === key.toLowerCase());
  const project = byKey ?? byNameOrId(list, key, "project");
  const to = path.resolve(dir);
  if (project.path === to) return [`${project.name} is already at ${to}`];
  const moved = await api<Project>(port, "PATCH", `/projects/${q(project.id)}`, { path: to });
  return [`${moved.name} (${moved.key}) moved: ${project.path} → ${moved.path}`];
}

/** Points a workspace (by name or id) at the folder it moved to; its projects follow. */
export async function wsPath(port: number, key: string, dir: string): Promise<string[]> {
  const ws = byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), key, "workspace");
  const to = path.resolve(dir);
  if (ws.rootPath === to) return [`${ws.name} is already at ${to}`];
  const moved = await api<Workspace>(port, "PATCH", `/workspaces/${q(ws.id)}`, { rootPath: to });
  const projects = await api<Project[]>(port, "GET", `/projects?workspaceId=${q(ws.id)}&includeArchived=true`);
  return [`${moved.name} moved: ${ws.rootPath} → ${moved.rootPath}`, ...projects.map((p) => `  ${p.key ?? p.name}  ${p.path}`)];
}

export async function wsAdd(port: number, name: string, dir: string): Promise<string[]> {
  const ws = await api<Workspace>(port, "POST", "/workspaces", { name, rootPath: path.resolve(dir) });
  return [`created workspace ${ws.name} (${ws.id}) at ${ws.rootPath}`, `next: slate ws scan ${JSON.stringify(ws.name)} --register`];
}

export async function wsScan(port: number, key: string, register: boolean): Promise<string[]> {
  const ws = byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), key, "workspace");
  const candidates = await api<ScanCandidate[]>(port, "POST", `/workspaces/${q(ws.id)}/scan`);
  if (candidates.length === 0) return [`no git repositories under ${ws.rootPath}`];
  const lines: string[] = [];
  for (const c of candidates) {
    if (c.registered) lines.push(`  registered  ${c.name}  ${c.path}`);
    else if (register) {
      const p = await api<Project>(port, "POST", "/projects", { workspaceId: ws.id, name: c.name, path: c.path });
      lines.push(`  added       ${p.name}  ${p.path}`);
    } else lines.push(`  new         ${c.name}  ${c.path}`);
  }
  const fresh = candidates.filter((c) => !c.registered).length;
  if (!register && fresh > 0) lines.push(`${fresh} new; run with --register to add them as projects`);
  return lines;
}

export async function addItem(
  port: number,
  cwd: string,
  input: { title: string; status?: string; milestone?: string; blockedBy: string[] },
): Promise<string[]> {
  const project = await contextProject(port, cwd);
  const item = await api<ItemDetail>(port, "POST", "/items", {
    projectId: project.id,
    title: input.title,
    ...(input.status ? { status: input.status } : {}),
    ...(input.milestone ? { milestone: input.milestone } : {}),
    ...(input.blockedBy.length ? { blockedBy: input.blockedBy } : {}),
  });
  const blocked = item.links?.blockedBy?.length ? `, blocked by ${item.links.blockedBy.map((b) => b.key ?? b.id).join(", ")}` : "";
  return [`added ${item.key ?? item.id} to ${project.name} in ${item.status}${item.milestone ? ` (${item.milestone})` : ""}${blocked}: ${item.title}`];
}

export function formatNext(project: Project, next: NextResult, milestone?: string | null): string[] {
  const passed = [next.skippedBlocked && `${next.skippedBlocked} blocked`, next.skippedClaimed && `${next.skippedClaimed} claimed by others`].filter(Boolean);
  const skipped = passed.length ? ` (skipped ${passed.join(", ")})` : "";
  const item = next.item;
  const scope = milestone === undefined ? "" : milestone === null ? " without a milestone" : ` in milestone ${milestone}`;
  if (!item) return [`nothing to pick up in ${project.name}: no unblocked items${scope} in active or backlog columns${skipped}`];
  const lines = [`${item.title}  [${item.status}]  ${item.key ?? item.id}${skipped}`];
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`].filter(Boolean);
  if (meta.length) lines.push(`  ${meta.join(" · ")}`);
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`), "");
  for (const ref of item.refs) lines.push(`  ref      ${ref.type} ${ref.artifact ? `${ref.artifact.key ?? ref.artifact.id} ${ref.artifact.title}` : ref.target}${ref.label ? ` (${ref.label})` : ""}`);
  for (const b of item.links.blockedBy) lines.push(`  blocker  ${b.key ?? b.id} ${b.title} [${b.status}]`);
  return lines;
}

/** `milestone` keeps to one milestone; `null` asks for items without one. */
export async function nextItem(port: number, cwd: string, milestone?: string | null): Promise<string[]> {
  const project = await contextProject(port, cwd);
  const filter = milestone === undefined ? "" : `?milestone=${q(milestone ?? "")}`;
  return formatNext(project, await api<NextResult>(port, "GET", `/projects/${q(project.id)}/next${filter}`), milestone);
}

/** One line per comment (`new`, `tracked` or `added`, then `path:line`, the kind, the text and its item), then a summary. */
export function formatTodos(project: Project, scan: TodoScan, add: boolean): string[] {
  if (scan.todos.length === 0) return [`no TODO or FIXME comments in ${project.name} (${plural(scan.files, "file")} read)`];
  const where = (t: TodoComment) => `${t.path}:${t.line}`;
  const width = Math.max(...scan.todos.map((t) => where(t).length));
  const lines = scan.todos.map((t) => {
    const state = t.created ? "added" : t.item ? "tracked" : "new";
    const item = t.item ? `  (${t.item.key ?? t.item.id}${t.created ? "" : `, ${t.item.status}`})` : "";
    return `  ${state.padEnd(8)} ${where(t).padEnd(width)}  ${t.kind.padEnd(5)}  ${t.text || "-"}${item}`;
  });
  const tracked = scan.todos.filter((t) => t.item && !t.created).length;
  const fresh = scan.todos.length - tracked - scan.created;
  const counts = [`${tracked} tracked`, add ? `${scan.created} added to the backlog` : `${fresh} new`].join(", ");
  lines.push(`${plural(scan.todos.length, "TODO/FIXME comment")} in ${project.name}: ${counts}`);
  if (!add && fresh > 0) lines.push("run with --add to create backlog items for the new ones");
  if (scan.truncated) lines.push("the scan stopped at its limit; the list is partial");
  return lines;
}

/** Lists the TODO and FIXME comments of the project containing `cwd`; `add` creates items for the new ones. */
export async function scanTodos(port: number, cwd: string, add: boolean): Promise<string[]> {
  const project = await contextProject(port, cwd);
  return formatTodos(project, await api<TodoScan>(port, "POST", `/projects/${q(project.id)}/scan-todos`, { add }), add);
}

/** Markdown for one project: by name or id, else the project containing `cwd`. Falls back to a read-only snapshot. */
export async function exportProject(port: number, home: string, cwd: string, key?: string): Promise<string> {
  if (await health(port)) {
    const project = key
      ? byNameOrId(await api<Project[]>(port, "GET", "/projects?includeArchived=true"), key, "project")
      : await contextProject(port, cwd);
    return apiText(port, `/projects/${q(project.id)}/export.md`);
  }
  return withSnapshot(home, (services) => {
    const project = key ? byNameOrId(services.projects.list({ includeArchived: true }), key, "project") : services.projects.require({ cwd });
    return services.export.project(project.id);
  });
}

export interface ImportFlags {
  project?: string;
  dryRun: boolean;
  prune: boolean;
  force: boolean;
}

/** Applies a board file to one project: by name or id, else the project containing `cwd`. */
export async function importProject(port: number, cwd: string, markdown: string, flags: ImportFlags): Promise<{ project: Project; result: ImportResult }> {
  const project = flags.project
    ? byNameOrId(await api<Project[]>(port, "GET", "/projects?includeArchived=true"), flags.project, "project")
    : await contextProject(port, cwd);
  const result = await api<ImportResult>(port, "POST", `/projects/${q(project.id)}/import`, {
    markdown,
    dryRun: flags.dryRun,
    prune: flags.prune,
    force: flags.force,
  });
  return { project, result };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatImport(file: string, project: Project, r: ImportResult): string[] {
  const lines: string[] = [];
  for (const i of r.created) lines.push(`  created     ${i.id}  ${i.title}`);
  for (const i of r.updated) lines.push(`  updated     ${i.id}  ${i.title} (${i.fields.join(", ")})`);
  for (const i of r.moved) lines.push(`  moved       ${i.id}  ${i.title} (${i.from} -> ${i.to})`);
  for (const i of r.deleted) lines.push(`  deleted     ${i.id}  ${i.title}`);
  for (const i of r.conflicts) {
    lines.push(`  conflict    ${i.id}  ${i.title} (line ${i.line}): changed on the board since the file was exported (revision ${i.boardRevision}, file has ${i.fileRevision})`);
  }
  for (const w of r.warnings) lines.push(`  warning     ${w}`);
  const board = [r.columnsChanged && "columns", r.milestonesChanged && "milestones", r.descriptionChanged && "description"].filter(Boolean);
  if (board.length > 0) lines.push(`  project     ${board.join(", ")} updated`);
  const counts = [
    `${r.created.length} created`,
    `${r.updated.length} updated`,
    `${r.moved.length} moved`,
    `${r.reordered} reordered`,
    `${r.deleted.length} deleted`,
    plural(r.linksAdded + r.linksRemoved, "link change"),
  ].join(", ");
  const head = r.dryRun ? `dry run of ${file} into ${project.name} (nothing changed)` : `imported ${file} into ${project.name}`;
  lines.push(`${head}: ${counts}`);
  if (r.conflicts.length > 0) lines.push(`${plural(r.conflicts.length, "conflict")} skipped; export again and redo the edit, or pass --force to overwrite the board`);
  return lines;
}

export { ApiError };

/** `slate/SLT-42-ship-the-importer`: the key, then the title in lowercase ASCII words, 40 characters at most. */
export function branchName(key: string, title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `slate/${key}-${slug}` : `slate/${key}`;
}

/**
 * `slate start <item>`: creates and checks out `slate/<key>-<title>` in the project's repository and
 * moves the item to the first active column. Refuses a dirty working tree (untracked files are fine)
 * and a branch that already exists.
 */
export async function startItem(port: number, cwd: string, ref: string, git: Runner = run): Promise<string[]> {
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q((await contextProject(port, cwd)).id)}`);
  const id = /^\d{1,9}$/.test(ref.trim()) && project.key ? `${project.key}-${ref.trim()}` : ref.trim();
  const item = await api<ItemDetail>(port, "GET", `/items/${q(id)}`);
  if (item.projectId !== project.id) throw new Error(`${item.key ?? item.id} is in another project; run slate start from that project's directory`);
  const inRepo = (args: string[]) => git("git", ["-C", cwd, ...args]);
  if ((await inRepo(["rev-parse", "--is-inside-work-tree"])).code !== 0) throw new Error(`${cwd} is not in a git repository`);
  const dirty = await inRepo(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.stdout.trim()) throw new Error("the working tree has uncommitted changes; commit or stash them first");
  const branch = branchName(item.key ?? item.id, item.title);
  if ((await inRepo(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0) {
    throw new Error(`branch ${branch} already exists; switch to it with: git switch ${branch}`);
  }
  const created = await inRepo(["switch", "-c", branch]);
  if (created.code !== 0) throw new Error(`git switch -c ${branch} failed: ${(created.stderr || created.stdout).trim().split("\n")[0]}`);
  const active = project.statuses.find((s) => s.kind === "active");
  const current = project.statuses.find((s) => s.key === item.status);
  let moved = "";
  if (active && current?.kind !== "active" && current?.kind !== "done") {
    await api(port, "POST", `/items/${q(item.id)}/move`, { status: active.key, expectedRevision: item.revision });
    moved = `, moved to ${active.label}`;
  }
  // Claimed for this worktree, so agents in other worktrees (get_next) leave it alone.
  const top = (await inRepo(["rev-parse", "--show-toplevel"])).stdout.trim() || cwd;
  await api(port, "POST", `/items/${q(item.id)}/claim`, { by: top, force: true });
  return [`started ${item.key ?? item.id} on ${branch}${moved}: ${item.title}`];
}

/** The item the cwd's branch names (`slate/<key>-…`), or a line saying there is none. */
export async function currentItem(port: number, cwd: string): Promise<string[]> {
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`);
  if (!ctx.item) {
    const where = ctx.branch ? `branch ${ctx.branch} names no item` : "not on a branch";
    return [`no current item: ${where}${ctx.project ? "; start one with slate start <item>" : ""}`];
  }
  // The column's label ("In motion"), as people read it on the board.
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q(ctx.item.projectId)}`);
  const column = project.statuses.find((s) => s.key === ctx.item!.status)?.label ?? ctx.item.status;
  return [`${ctx.item.key ?? ctx.item.id}  ${ctx.item.title}  [${column}]`];
}

/** The item `ref` names (key, bare number, id), or with no ref the item the cwd's branch names. */
async function itemFor(port: number, cwd: string, ref?: string): Promise<{ item: ItemDetail; project: ProjectDetail }> {
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`);
  if (ref === undefined) {
    if (!ctx.item) throw new Error(`no item given and ${ctx.branch ? `branch ${ctx.branch} names none` : "no branch"}; pass a key, or slate start <item>`);
    ref = ctx.item.id;
  }
  const projectKey = ctx.project?.key;
  const id = /^\d{1,9}$/.test(ref.trim()) && projectKey ? `${projectKey}-${ref.trim()}` : ref.trim();
  const item = await api<ItemDetail>(port, "GET", `/items/${q(id)}`);
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q(item.projectId)}`);
  return { item, project };
}

/** A column by key or label, any case. */
function statusNamed(statuses: Status[], name: string): Status {
  const wanted = name.trim().toLowerCase();
  const found = statuses.find((s) => s.key === wanted || s.label.toLowerCase() === wanted);
  if (!found) throw new Error(`no column '${name}'; columns: ${statuses.map((s) => s.key).join(", ")}`);
  return found;
}

const label = (item: { key: string | null; id: string }) => item.key ?? item.id;

/** `slate ls`: the cwd's project, column by column; done columns only with `all`. */
export async function listItems(port: number, cwd: string, options: { all?: boolean; status?: string; milestone?: string } = {}): Promise<string[]> {
  const project = await contextProject(port, cwd);
  const board = await api<Board>(port, "GET", `/projects/${q(project.id)}/board?includeDone=${options.all ? "true" : "false"}`);
  const columns = options.status ? [statusNamed(board.columns, options.status).key] : null;
  const lines: string[] = [];
  for (const column of board.columns) {
    if (columns && !columns.includes(column.key)) continue;
    if (column.kind === "done" && !options.all && !columns) {
      lines.push(`${column.label} (${column.count})`);
      continue;
    }
    const items = options.milestone ? column.items.filter((i) => (i.milestone ?? "").toLowerCase() === options.milestone!.toLowerCase()) : column.items;
    lines.push(`${column.label} (${items.length})`);
    for (const i of items) {
      const meta = [i.milestone, i.blocked && "blocked", i.priority === 3 && "high"].filter(Boolean).join(" · ");
      lines.push(`  ${label(i).padEnd(9)} ${i.title}${meta ? `  [${meta}]` : ""}`);
    }
  }
  return lines;
}

/** `slate show [item]`: one item in full, its commits included. */
export async function showItem(port: number, cwd: string, ref?: string): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const status = project.statuses.find((s) => s.key === item.status);
  const commits = await api<ItemCommit[]>(port, "GET", `/items/${q(item.id)}/commits`);
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`].filter(Boolean);
  const lines = [`${label(item)}  ${item.title}`, `  ${status?.label ?? item.status} · ${project.name}${meta.length ? ` · ${meta.join(" · ")}` : ""}`];
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`));
  const section = (name: string, rows: string[]) => rows.length && lines.push("", `  ${name}`, ...rows.map((r) => `    ${r}`));
  section("refs", item.refs.filter((r) => r.type !== "commit").map((r) => `${r.type} ${r.target}${r.label ? ` (${r.label})` : ""}`));
  section("blocked by", item.links.blockedBy.map((b) => `${label(b)} ${b.title}${b.done ? " (done)" : ""}`));
  section("blocks", item.links.blocks.map((b) => `${label(b)} ${b.title}`));
  section("related", item.links.relates.map((b) => `${label(b)} ${b.title}`));
  section("commits", commits.map((c) => `${c.shortSha} ${c.subject} (${c.date.slice(0, 10)}${c.projectId === item.projectId ? "" : `, ${c.projectName}`})`));
  return lines;
}

/** `slate mv <item> <column>`: a column by key or label; `top` puts it first there. */
export async function moveItem(port: number, cwd: string, ref: string, column: string, top = false): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const to = statusNamed(project.statuses, column);
  await api(port, "POST", `/items/${q(item.id)}/move`, { status: to.key, ...(top ? { position: "top" } : {}), expectedRevision: item.revision });
  return [`moved ${label(item)} to ${to.label}: ${item.title}`];
}

/**
 * `slate done [item] [--commit <sha>|HEAD]`: the item (else the branch's) to the first done column. With
 * a commit, it is checked against the workspace's repositories and attached, as move_item's commit does.
 */
export async function doneItem(port: number, cwd: string, ref?: string, commit?: string, git: Runner = run): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const done = project.statuses.find((s) => s.kind === "done");
  if (!done) throw new Error(`${project.name} has no done column`);
  let sha = commit;
  if (commit !== undefined && !/^[0-9a-f]{4,64}$/i.test(commit)) {
    const resolved = await git("git", ["-C", cwd, "rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
    if (resolved.code !== 0) throw new Error(`${commit} is not a commit in ${cwd}`);
    sha = resolved.stdout.trim();
  }
  await api(port, "POST", `/items/${q(item.id)}/move`, { status: done.key, ...(sha ? { commit: sha } : {}), expectedRevision: item.revision });
  return [`done ${label(item)}${sha ? ` with ${sha.slice(0, 7)}` : ""}: ${item.title}`];
}
