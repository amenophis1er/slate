import type { Board, ItemDetail, ItemMove, ItemTouch, MilestoneTouch, Overview, Project, ProjectDetail, RefContent, Status, Workspace, WorkspaceWithCounts } from "@slate/core";
import { said } from "@slate/mcp/brief";
import { byNameOrId, contextProject, itemFor, label, PROJECT_HINT } from "./client.js";
import { type Sure, sure } from "./confirm.js";
import { api, apiText } from "./http.js";
import { findRef } from "./items.js";
import { time } from "./thread.js";

// What is set up once and changed rarely: workspaces, a project's settings, its columns; and what deletes.

const q = encodeURIComponent;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const named = (p: { name: string; key: string | null }) => `${p.name}${p.key ? ` (${p.key})` : ""}`;
const HERE = "; name one: its key, name or id";

const workspaceNamed = async (port: number, ref: string) => byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), ref, "workspace");

/** `slate ws ls`. */
export async function listWorkspaces(port: number, json = false): Promise<string[]> {
  const all = await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces");
  if (json) return [JSON.stringify(all.map((w) => ({ id: w.id, name: w.name, rootPath: w.rootPath, projects: w.projectCount, ...said({ personal: w.personal, missing: w.missing }) })))];
  if (all.length === 0) return ["no workspaces; make one with slate ws add <name> <path>"];
  return all.map((w) => `${w.name}  ${w.rootPath}  [${count(w.projectCount, "project")}${w.missing ? " · its folder is missing" : ""}]`);
}

export async function renameWorkspace(port: number, ref: string, name: string): Promise<string[]> {
  const ws = await workspaceNamed(port, ref);
  const now = await api<Workspace>(port, "PATCH", `/workspaces/${q(ws.id)}`, { name });
  return [`renamed ${ws.name} to ${now.name}`];
}

/** `slate ws rm`: with its projects; the files stay. */
export async function removeWorkspace(port: number, ref: string, asked: Sure): Promise<string[]> {
  const ws = await workspaceNamed(port, ref);
  // Its archived projects go too: the workspace's own count leaves them out.
  const { projects } = (await api<Overview>(port, "GET", "/overview")).workspaces.find((w) => w.id === ws.id)!;
  const archived = projects.filter((p) => p.archived).length;
  const items = projects.reduce((n, p) => n + Object.values(p.counts).reduce((a, b) => a + b, 0), 0);
  await sure(asked, `workspace ${ws.name} with its ${count(projects.length, "project")}${archived ? ` (${archived} archived)` : ""}, their ${count(items, "item")}, artifacts and issues (not the files in ${ws.rootPath})`);
  const { keptFolders = [] } = await api<{ keptFolders?: string[] }>(port, "DELETE", `/workspaces/${q(ws.id)}`);
  return [`deleted workspace ${ws.name}`, ...keptFolders.map((f) => `a folder slate kept for one of its projects has files in it, so it stays: ${f}`)];
}

/** `slate ws export`: every project of the workspace in one markdown text. */
export async function exportWorkspace(port: number, ref: string): Promise<string> {
  return apiText(port, `/workspaces/${q((await workspaceNamed(port, ref)).id)}/export.md`);
}

/** A project as `--json` gives it, without what is off or empty. */
const projectJson = ({ archRun, ...p }: Project) => said({ ...p, archRun: archRun && said(archRun) });

/** `slate project ls`. */
export async function listProjects(port: number, options: { workspace?: string; archived?: boolean; json?: boolean } = {}): Promise<string[]> {
  const spaces = await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces");
  const ws = options.workspace === undefined ? null : byNameOrId(spaces, options.workspace, "workspace");
  const list = await api<Project[]>(port, "GET", `/projects?includeArchived=${options.archived === true}${ws ? `&workspaceId=${q(ws.id)}` : ""}`);
  if (options.json) return [JSON.stringify(list.map(projectJson))];
  if (list.length === 0) return ["no projects; add one with slate project add <name> [--path <folder>]"];
  const where = new Map(spaces.map((w) => [w.id, w.name]));
  return list.map((p) => {
    const notes = [p.archived && "archived", p.missing && "its folder is missing"].filter(Boolean).join(" · ");
    return `${(p.key ?? "").padEnd(5)} ${p.name}  ${where.get(p.workspaceId) ?? ""}  ${p.noRepository ? "no repository" : p.path}${notes ? `  [${notes}]` : ""}`;
  });
}

const columnLine = (s: Pick<Status, "key" | "label" | "kind" | "isDefault">) => `  ${s.key.padEnd(12)} ${s.label}  [${s.kind}${s.isDefault ? " · default" : ""}]`;

/** `slate project show [<project>]`: its settings and columns. */
export async function showProject(port: number, cwd: string, ref?: string, json = false): Promise<string[]> {
  const { id } = await contextProject(port, cwd, ref, HERE);
  const p = await api<ProjectDetail>(port, "GET", `/projects/${q(id)}`);
  if (json) return [JSON.stringify(projectJson(p))];
  const onOff = (on: boolean) => (on ? "on" : "off");
  const rows: [string, string][] = [
    ["path", p.noRepository ? "no repository" : `${p.path}${p.missing ? " (missing)" : ""}`],
    ...(p.description ? [["description", p.description.replace(/\s*\n\s*/g, " ")] as [string, string]] : []),
    ["milestones", p.milestones.join(", ") || "none"],
    ["roadmap file", p.roadmapFile ?? "none"],
    ["arch auto", onOff(p.archAuto)],
    ["git moves", onOff(p.gitTransitions)],
    ["cdns", onOff(p.artifactCdns)],
    ...(p.pinned === null ? [] : [["pinned", `at place ${p.pinned}`] as [string, string]]),
  ];
  return [
    `${named(p)}${p.archived ? "  [archived]" : ""}`,
    ...rows.map(([name, value]) => `  ${name.padEnd(13)} ${value}`),
    "",
    `  columns${p.inheritsStatuses ? ", the workspace's" : ", its own"}`,
    ...p.statuses.map((s) => `  ${columnLine(s)}`),
  ];
}

export interface ProjectSettings {
  name?: string;
  key?: string;
  /** Empty clears it. */
  description?: string;
  /** The whole list, in order. */
  milestones?: string[];
  /** A milestone no longer in the list, and the one its items go to; null for none. */
  remap?: Record<string, string | null>;
  roadmapFile?: string | null;
  archAuto?: boolean;
  gitTransitions?: boolean;
  artifactCdns?: boolean;
}

/** `slate project set [<project>]`: only what is given changes. */
export async function setProject(port: number, cwd: string, ref: string | undefined, { description, ...settings }: ProjectSettings): Promise<string[]> {
  const project = await contextProject(port, cwd, ref, HERE);
  const changes = { ...settings, ...(description === undefined ? {} : { description: description === "" ? null : description }) };
  const now = await api<ProjectDetail>(port, "PATCH", `/projects/${q(project.id)}`, changes);
  const words: Record<string, string> = { roadmapFile: "roadmap file", archAuto: "arch auto", gitTransitions: "git moves", artifactCdns: "cdns" };
  return [`changed ${named(now)}: ${Object.keys(changes).filter((k) => k !== "remap").map((k) => words[k] ?? k).join(", ")}`];
}

export async function archiveProject(port: number, cwd: string, ref: string | undefined, archived: boolean): Promise<string[]> {
  const project = await contextProject(port, cwd, ref, HERE);
  if (project.archived === archived) return [`${named(project)} is ${archived ? "archived already" : "not archived"}`];
  await api(port, "PATCH", `/projects/${q(project.id)}`, { archived });
  return [archived ? `archived ${named(project)}; slate project unarchive ${project.key ?? project.id} brings it back` : `${named(project)} is back`];
}

/** `slate project rm <project>`: always named, never the one the cwd happens to be in. */
export async function removeProject(port: number, cwd: string, ref: string, asked: Sure): Promise<string[]> {
  const project = await contextProject(port, cwd, ref);
  const board = await api<Board>(port, "GET", `/projects/${q(project.id)}/board`);
  const items = board.columns.reduce((n, c) => n + c.count, 0);
  await sure(asked, `${named(project)} with its ${count(items, "item")}, its artifacts and issues (${project.noRepository ? "it has no repository" : `not the files in ${project.path}`}; slate project archive only hides it)`);
  const { keptFolder } = await api<{ keptFolder?: string }>(port, "DELETE", `/projects/${q(project.id)}`);
  return [`deleted ${named(project)}`, ...(keptFolder ? [`the folder slate kept for it has files in it, so it stays: ${keptFolder}`] : [])];
}

/** Whose columns: a workspace's, or a project's (named, or the cwd's). */
export interface ColumnsOf {
  workspace?: string;
  project?: string;
}

async function columnsAt(port: number, cwd: string, of: ColumnsOf): Promise<{ at: string; name: string; project: boolean }> {
  if (of.workspace !== undefined) {
    const ws = await workspaceNamed(port, of.workspace);
    return { at: `/workspaces/${q(ws.id)}/statuses`, name: `workspace ${ws.name}`, project: false };
  }
  const project = await contextProject(port, cwd, of.project, "; name one with --project <key>, or --workspace <workspace>");
  return { at: `/projects/${q(project.id)}/statuses`, name: named(project), project: true };
}

const columnJson = ({ key, label: name, kind, isDefault }: Status) => ({ key, label: name, kind, ...(isDefault ? { isDefault } : {}) });

/** `slate columns`: with `json`, the list `slate columns set` takes back. */
export async function showColumns(port: number, cwd: string, of: ColumnsOf, json = false): Promise<string[]> {
  const { at, name } = await columnsAt(port, cwd, of);
  const list = await api<Status[]>(port, "GET", at);
  return json ? [JSON.stringify(list.map(columnJson))] : [`the columns of ${name}`, ...list.map(columnLine)];
}

/** `slate columns set <file|->`, and `reset` with no list: back to the workspace's. */
export async function setColumns(port: number, cwd: string, of: ColumnsOf, text: string | null, remap: Record<string, string>): Promise<string[]> {
  const { at, name, project } = await columnsAt(port, cwd, of);
  if (text === null && !project) throw new Error("a workspace has nobody to take its columns from; slate columns set gives it others");
  const statuses = text === null ? [] : jsonList(text, "the columns", COLUMN_FIELDS);
  // An empty list would mean the workspace's columns: `reset` says that.
  if (text !== null && statuses.length === 0) throw new Error("no columns in the list; slate columns reset takes the workspace's");
  const list = await api<Status[]>(port, "PUT", at, { statuses, remap });
  return [text === null ? `${name} has its workspace's columns again` : `changed the columns of ${name}`, ...list.map(columnLine)];
}

const COLUMN_FIELDS = ["key", "label", "kind", "isDefault"];
const ITEM_FIELDS = ["title", "details", "status", "milestone", "priority", "tags", "refs", "blockedBy", "position", "after", "before"];

/** A JSON list of objects with these fields, or what is wrong with it: the server drops a field it does not know without a word. */
export function jsonList(text: string, what: string, fields: string[]): Record<string, unknown>[] {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: not JSON (${(err as Error).message})`);
  }
  if (!Array.isArray(list) || list.some((x) => x === null || typeof x !== "object" || Array.isArray(x))) throw new Error(`${what}: not a JSON list of objects`);
  const odd = (list as object[]).flatMap((x) => Object.keys(x)).find((k) => !fields.includes(k));
  if (odd !== undefined) throw new Error(`${what}: no field is called '${odd}'; there are ${fields.join(", ")}`);
  return list as Record<string, unknown>[];
}

/** `slate add --from <file|->`: all of them, or none when one is refused. */
export async function addItems(port: number, cwd: string, text: string, project?: string): Promise<string[]> {
  const items = jsonList(text, "the items", ITEM_FIELDS);
  if (items.length === 0) throw new Error("no items in the list, so none was added");
  const to = await contextProject(port, cwd, project, PROJECT_HINT);
  const made = await api<ItemDetail[]>(port, "POST", "/items", { projectId: to.id, items });
  return [`added ${count(made.length, "item")} to ${to.name}`, ...made.map((i) => `  ${label(i).padEnd(9)} ${i.title}  [${i.status}]`)];
}

/** `slate rm <item>`: always named, never the branch's. */
export async function removeItem(port: number, cwd: string, ref: string, asked: Sure): Promise<string[]> {
  const { item } = await itemFor(port, cwd, ref);
  await sure(asked, `${label(item)} "${item.title}" with its thread, reviews and links`);
  await api(port, "DELETE", `/items/${q(item.id)}`);
  return [`deleted ${label(item)}: ${item.title}`];
}

/** `slate ref show [item] <target>`: the file's text exactly, or only the lines the ref names. */
export async function showRef(port: number, cwd: string, options: { item?: string; ref: string; full: boolean }): Promise<string> {
  const { item, ref } = await findRef(port, cwd, options);
  if (ref.type !== "file") throw new Error(`${ref.target} on ${label(item)} is a ${ref.type}; only a file has content to show`);
  const file = await api<RefContent>(port, "GET", `/items/${q(item.id)}/refs/${q(ref.id)}/content${options.full ? "?full=true" : ""}`);
  if (file.state === "missing") throw new Error(`${file.path} is not there any more`);
  if (file.state === "binary") throw new Error(`${file.path} is not text (${file.size} bytes)`);
  return file.content;
}

/** `slate touched [item]`: which parts of the architecture an item's commits changed, or without one a project's (a milestone's). */
export async function touched(port: number, cwd: string, options: { item?: string; milestone?: string | null; project?: string; json?: boolean }): Promise<string[]> {
  const files = (n: number) => count(n, "file");
  if (options.item !== undefined) {
    const { item } = await itemFor(port, cwd, options.item);
    const touch = await api<ItemTouch>(port, "GET", `/items/${q(item.id)}/components`);
    if (options.json) return [JSON.stringify(touch)];
    return touchLines(touch, `${label(item)}, ${count(touch.commits, "commit")}`, touch.components.flatMap((c) => [`  ${c.label}  ${files(c.files)}`, ...c.paths.map((p) => `    ${p}`)]));
  }
  const project = await contextProject(port, cwd, options.project, PROJECT_HINT);
  const touch = await api<MilestoneTouch>(port, "GET", `/projects/${q(project.id)}/touch${options.milestone === undefined ? "" : `?milestone=${q(options.milestone ?? "")}`}`);
  if (options.json) return [JSON.stringify(touch)];
  const scope = options.milestone === undefined ? "" : options.milestone === null ? " without a milestone" : ` in ${options.milestone}`;
  return touchLines(touch, `${project.name}, ${count(touch.items, "item")}${scope} with commits`, touch.components.map((c) => `  ${c.label}  ${count(c.items, "item")} · ${files(c.files)}`));
}

function touchLines(touch: Pick<ItemTouch, "model" | "truncated">, head: string, lines: string[]): string[] {
  if (touch.model === null) return [`${head}: the project has no architecture model yet; slate arch generate makes one`];
  if (lines.length === 0) return [`${head}: nothing of the project's was changed`];
  return [head, ...lines, ...(touch.truncated ? ["a commit changed more files than are read, so there are more"] : [])];
}

/** A date alone is that day's midnight here, as the times printed are; anything else is the server's to read. */
function instant(given: string): string {
  const day = /^\d{4}-\d\d-\d\d$/.test(given.trim()) ? new Date(`${given.trim()}T00:00:00`) : null;
  // The 30th of February is no day; Date makes it one of March, and the server refuses it.
  return day && day.getDate() === Number(given.trim().slice(-2)) ? day.toISOString() : given;
}

/** `slate moves [item]`: an item's changes of column, or without one the project's, oldest first. */
export async function listMoves(port: number, cwd: string, options: { item?: string; project?: string; since?: string; until?: string; json?: boolean }): Promise<string[]> {
  const who = (m: ItemMove) => (m.by === "agent" ? (m.client ?? "an agent") : m.by === "user" ? "you" : m.by);
  const line = (m: ItemMove) => [time(m.at), m.from ? `${m.from.label ?? m.from.key} → ${m.to.label}` : `made in ${m.to.label}`, who(m)].filter(Boolean).join("  ");
  if (options.item !== undefined) {
    const { item } = await itemFor(port, cwd, options.item);
    const moves = await api<ItemMove[]>(port, "GET", `/items/${q(item.id)}/moves`);
    if (options.json) return [JSON.stringify(moves)];
    if (moves.length === 0) return [`no moves of ${label(item)} are recorded: ${item.title}`];
    return [`${label(item)}  ${item.title}`, ...moves.map((m) => `  ${line(m)}`)];
  }
  const project = await contextProject(port, cwd, options.project, PROJECT_HINT);
  const range = new URLSearchParams({ ...(options.since ? { since: instant(options.since) } : {}), ...(options.until ? { until: instant(options.until) } : {}) });
  const moves = await api<ItemMove[]>(port, "GET", `/projects/${q(project.id)}/moves?${range}`);
  if (options.json) return [JSON.stringify(moves)];
  if (moves.length === 0) return [`no moves in ${project.name}${range.size ? " in that time" : " are recorded"}`];
  const titles = new Map((await api<Board>(port, "GET", `/projects/${q(project.id)}/board?includeDone=true`)).columns.flatMap((c) => c.items.map((i) => [i.id, i])));
  return moves.map((m) => {
    const item = titles.get(m.itemId);
    return `${(item ? label(item) : m.itemId).padEnd(9)} ${line(m)}${item ? `  ${item.title}` : ""}`;
  });
}
