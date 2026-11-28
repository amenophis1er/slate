import path from "node:path";
import type { Context, ImportResult, ItemDetail, NextResult, Project, ProjectDetail, ScanCandidate, Workspace, WorkspaceWithCounts } from "@slate/core";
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
  const skipped = next.skippedBlocked ? ` (skipped ${next.skippedBlocked} blocked)` : "";
  const item = next.item;
  const scope = milestone === undefined ? "" : milestone === null ? " without a milestone" : ` in milestone ${milestone}`;
  if (!item) return [`nothing to pick up in ${project.name}: no unblocked items${scope} in active or backlog columns${skipped}`];
  const lines = [`${item.title}  [${item.status}]  ${item.key ?? item.id}${skipped}`];
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`].filter(Boolean);
  if (meta.length) lines.push(`  ${meta.join(" · ")}`);
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`), "");
  for (const ref of item.refs) lines.push(`  ref      ${ref.type} ${ref.target}${ref.label ? ` (${ref.label})` : ""}`);
  for (const b of item.links.blockedBy) lines.push(`  blocker  ${b.key ?? b.id} ${b.title} [${b.status}]`);
  return lines;
}

/** `milestone` keeps to one milestone; `null` asks for items without one. */
export async function nextItem(port: number, cwd: string, milestone?: string | null): Promise<string[]> {
  const project = await contextProject(port, cwd);
  const filter = milestone === undefined ? "" : `?milestone=${q(milestone ?? "")}`;
  return formatNext(project, await api<NextResult>(port, "GET", `/projects/${q(project.id)}/next${filter}`), milestone);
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
  return [`started ${item.key ?? item.id} on ${branch}${moved}: ${item.title}`];
}

/** The item the cwd's branch names (`slate/<key>-…`), or a line saying there is none. */
export async function currentItem(port: number, cwd: string): Promise<string[]> {
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`);
  if (!ctx.item) {
    const where = ctx.branch ? `branch ${ctx.branch} names no item` : "not on a branch";
    return [`no current item: ${where}${ctx.project ? "; start one with slate start <item>" : ""}`];
  }
  return [`${ctx.item.key ?? ctx.item.id}  ${ctx.item.title}  [${ctx.item.status}]`];
}
