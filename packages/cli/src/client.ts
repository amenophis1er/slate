import path from "node:path";
import type { Context, ItemDetail, NextResult, Project, ScanCandidate, Workspace, WorkspaceWithCounts } from "@roadboard/core";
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
  return [`created workspace ${ws.name} (${ws.id}) at ${ws.rootPath}`, `next: roadboard ws scan ${JSON.stringify(ws.name)} --register`];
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
  const blocked = item.links?.blockedBy?.length ? `, blocked by ${item.links.blockedBy.map((b) => b.id).join(", ")}` : "";
  return [`added ${item.id} to ${project.name} in ${item.status}${item.milestone ? ` (${item.milestone})` : ""}${blocked}: ${item.title}`];
}

export function formatNext(project: Project, next: NextResult): string[] {
  const skipped = next.skippedBlocked ? ` (skipped ${next.skippedBlocked} blocked)` : "";
  const item = next.item;
  if (!item) return [`nothing to pick up in ${project.name}: no unblocked items in active or backlog columns${skipped}`];
  const lines = [`${item.title}  [${item.status}]  ${item.id}${skipped}`];
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`].filter(Boolean);
  if (meta.length) lines.push(`  ${meta.join(" · ")}`);
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`), "");
  for (const ref of item.refs) lines.push(`  ref      ${ref.type} ${ref.target}${ref.label ? ` (${ref.label})` : ""}`);
  for (const b of item.links.blockedBy) lines.push(`  blocker  ${b.id} ${b.title} [${b.status}]`);
  return lines;
}

export async function nextItem(port: number, cwd: string): Promise<string[]> {
  const project = await contextProject(port, cwd);
  return formatNext(project, await api<NextResult>(port, "GET", `/projects/${q(project.id)}/next`));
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

export { ApiError };
