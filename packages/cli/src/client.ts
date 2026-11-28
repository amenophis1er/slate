import path from "node:path";
import type { Context, ImportResult, ItemDetail, NextResult, Project, ScanCandidate, TodoComment, TodoScan, Workspace, WorkspaceWithCounts } from "@slate/core";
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
