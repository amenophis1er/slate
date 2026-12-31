import path from "node:path";
import type { Board, Context, ImportResult, ItemCommit, ItemDetail, ItemPrs, NextResult, Overview, PrStatus, Project, ProjectDetail, Ref, ScanCandidate, Status, TodoComment, TodoScan, Workspace, WorkspaceWithCounts } from "@slate/core";
import { type Runner, run } from "./run.js";
import { ApiError, api, apiText } from "./http.js";
import { health } from "./local.js";
import { withSnapshot } from "./readonly.js";
import { briefNews, briefReviews, briefThread, said } from "@slate/mcp/brief";
import { reviewsLine } from "./review.js";
import { newsLines, pickedUp } from "./thread.js";

// Thin clients over the REST API. Only `export` reads the database directly, and only when no server answers.

const q = encodeURIComponent;

export function byNameOrId<T extends { id: string; name: string }>(list: T[], key: string, kind: string): T {
  const exact = list.find((x) => x.id === key);
  if (exact) return exact;
  const named = list.filter((x) => x.name.toLowerCase() === key.toLowerCase());
  if (named.length === 1) return named[0]!;
  if (named.length > 1) throw new Error(`${named.length} ${kind}s are named '${key}'; use the id (${named.map((x) => x.id).join(", ")})`);
  throw new Error(`no ${kind} named '${key}'`);
}

/**
 * The project the user names: by id, key or name. As written first, then in any case; when it is one project's key and
 * another's name, it asks rather than pick a board to write to.
 */
export function projectNamed<T extends { id: string; key: string | null; name: string }>(list: T[], ref: string): T {
  const wanted = ref.trim();
  const same = [(a: string) => a === wanted, (a: string) => a.toLowerCase() === wanted.toLowerCase()];
  const found = same.map((is) => list.filter((p) => p.id === wanted || (p.key && is(p.key)) || is(p.name))).find((some) => some.length > 0) ?? [];
  if (found.length === 1) return found[0]!;
  if (found.length === 0) throw new Error(`no project named '${ref}'; slate overview lists them with their keys`);
  throw new Error(`${found.length} projects go by '${ref}'; use the id (${found.map((p) => `${p.id}: ${p.name}, ${p.key}`).join("; ")})`);
}

/** The project named (`--project`), archived or not, else the one the cwd is in; `hint` says what to do when it is in none. */
export async function contextProject(port: number, cwd: string, named?: string, hint = ""): Promise<Project> {
  if (named !== undefined) return projectNamed(await api<Project[]>(port, "GET", "/projects?includeArchived=true"), named);
  const project = (await contextOrNone(port, cwd))?.project;
  if (!project) throw new Error(`${cwd} is not inside a registered project${hint}`);
  return project;
}

/** For the commands that take it. */
export const PROJECT_HINT = "; name one with --project <key>";

/** Where the cwd is, or null outside every workspace (the server answers that with an error). */
export function contextOrNone(port: number, cwd: string): Promise<Context | null> {
  return api<Context>(port, "GET", `/context?cwd=${q(cwd)}`).catch((err: unknown) => {
    if (err instanceof ApiError && err.status < 500) return null;
    throw err;
  });
}

/** Who claims an item here (`slate start`, `claim` and `next`): the top of the cwd's repository or worktree, else its project's folder. */
export async function claimant(port: number, cwd: string, git: Runner = run): Promise<string> {
  const top = await git("git", ["-C", cwd, "rev-parse", "--show-toplevel"]);
  return (top.code === 0 && top.stdout.trim()) || ((await contextOrNone(port, cwd))?.project?.path ?? cwd);
}

/** `A3` as the project's key for it (`SLT-A3`); anything else as it is. */
export function fullArtifactKey(ref: string, projectKey: string | null | undefined): string {
  return /^a\d{1,9}$/i.test(ref.trim()) && projectKey ? `${projectKey}-${ref.trim().toUpperCase()}` : ref.trim();
}

/** A bare number (`42`) as the project's key for it (`SLT-42`); anything else as it is. */
export function fullItemKey(ref: string, projectKey: string | null | undefined): string {
  return /^\d{1,9}$/.test(ref.trim()) && projectKey ? `${projectKey}-${ref.trim()}` : ref.trim();
}

/**
 * Makes a project of the folder `path`, or without one, of no repository. Its workspace is `workspace` (name or id);
 * else the one holding `path`; else, without a path, the one holding the cwd, else the only one (the server's rule).
 */
export async function projectAdd(port: number, cwd: string, name: string, options: { path?: string; workspace?: string }): Promise<string[]> {
  const workspaces = (await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces")).filter((w) => !w.personal);
  const { isInside, normalizePath } = await import("@slate/core");
  const dir = options.path === undefined ? undefined : normalizePath(options.path, cwd);
  const here = normalizePath(cwd);
  const ws = options.workspace !== undefined ? byNameOrId(workspaces, options.workspace, "workspace") : dir === undefined ? workspaces.find((w) => isInside(here, w.rootPath)) : undefined;
  const project = await api<Project>(port, "POST", "/projects", { name, ...(ws ? { workspaceId: ws.id } : {}), ...(dir === undefined ? {} : { path: dir }) });
  const where = workspaces.find((w) => w.id === project.workspaceId)?.name ?? project.workspaceId;
  if (!project.noRepository) return [`${project.name} (${project.key}) is in workspace ${where} at ${project.path}`];
  return [
    `created ${project.name} (${project.key}) in workspace ${where}, without a repository`,
    `agents reach it by its key (project_id ${project.key}, items ${project.key}-1…), the terminal with --project ${project.key}; if it gets a repository: slate project path ${project.key} <folder>`,
  ];
}

/** Points a project (by key, name or id) at the folder its repository moved to, or at its first one. */
export async function projectPath(port: number, key: string, dir: string): Promise<string[]> {
  const list = await api<Project[]>(port, "GET", "/projects?includeArchived=true");
  const project = projectNamed(list, key);
  const { normalizePath } = await import("@slate/core");
  const to = normalizePath(dir);
  if (project.path === to && !project.noRepository) return [`${project.name} is already at ${to}`];
  const moved = await api<ProjectDetail>(port, "PATCH", `/projects/${q(project.id)}`, { path: to });
  if (project.noRepository) {
    return [`${moved.name} (${moved.key}) now has its repository: ${moved.path}`, ...(moved.keptFolder ? [`the folder slate kept for it has files in it, so it stays: ${moved.keptFolder}`] : [])];
  }
  return [`${moved.name} (${moved.key}) moved: ${project.path} → ${moved.path}`];
}

/** Pins the project named, or the cwd's: at the end (`true`), at a place in the list, or not at all (`false`). */
export async function projectPin(port: number, cwd: string, ref: string | undefined, pinned: boolean | number): Promise<string[]> {
  const project = await contextProject(port, cwd, ref, "; name one: its key, name or id");
  const name = `${project.name} (${project.key})`;
  if (pinned === false && project.pinned === null) return [`${name} is not pinned`];
  const now = await api<ProjectDetail>(port, "PATCH", `/projects/${q(project.id)}`, { pinned });
  if (now.pinned === null) return [`unpinned ${name}`];
  if (now.archived) return [`${name} is pinned, and shows in the list once it is no longer archived`];
  return [`${name} is ${now.pinned === project.pinned ? "already " : ""}pinned, at place ${now.pinned}`];
}

/** `slate project pins`: the list as the sidebar shows it. */
export async function projectPins(port: number, json = false): Promise<string[]> {
  const { workspaces } = await api<Overview>(port, "GET", "/overview");
  const pins = workspaces
    .flatMap((w) => w.projects.filter((p) => p.pinned !== null && !p.archived).map((p) => ({ ...p, workspace: w.name })))
    .sort((a, b) => a.pinned! - b.pinned!);
  if (json) return [JSON.stringify(pins.map((p) => ({ pinned: p.pinned, id: p.id, key: p.key, name: p.name, workspace: p.workspace, inMotion: p.counts.active, openIssues: p.openIssues })))];
  if (pins.length === 0) return ["no pinned projects; pin one with slate project pin <project>"];
  return pins.map((p) => {
    const work = [p.counts.active > 0 ? `${p.counts.active} in motion` : "", p.openIssues > 0 ? `${p.openIssues} open issue${p.openIssues === 1 ? "" : "s"}` : ""].filter(Boolean);
    return `${String(p.pinned).padStart(2)}  ${(p.key ?? "").padEnd(5)} ${p.name}  ${p.workspace}${work.length ? `  [${work.join(" · ")}]` : ""}`;
  });
}

/** Points a workspace (by name or id) at the folder it moved to; its projects follow. */
export async function wsPath(port: number, key: string, dir: string): Promise<string[]> {
  const ws = byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), key, "workspace");
  const to = path.resolve(dir);
  if (ws.rootPath === to) return [`${ws.name} is already at ${to}`];
  const moved = await api<Workspace>(port, "PATCH", `/workspaces/${q(ws.id)}`, { rootPath: to });
  const projects = await api<Project[]>(port, "GET", `/projects?workspaceId=${q(ws.id)}&includeArchived=true`);
  return [`${moved.name} moved: ${ws.rootPath} → ${moved.rootPath}`, ...projects.map((p) => `  ${p.key ?? p.name}  ${p.noRepository ? "no repository" : p.path}`)];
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

/** Where in its column: first, or beside another item of it. */
export interface Place {
  top?: boolean;
  after?: string;
  before?: string;
}
const placeOf = ({ top, after, before }: Place, key: string | null) =>
  top ? { position: "top" } : after ? { after: fullItemKey(after, key) } : before ? { before: fullItemKey(before, key) } : {};

export async function addItem(
  port: number,
  cwd: string,
  input: { title: string; status?: string; milestone?: string; blockedBy: string[]; details?: string; priority?: number; tags?: string[]; project?: string } & Place,
): Promise<string[]> {
  const project = await contextProject(port, cwd, input.project, PROJECT_HINT);
  const item = await api<ItemDetail>(port, "POST", "/items", {
    projectId: project.id,
    title: input.title,
    ...(input.status ? { status: input.status } : {}),
    ...(input.milestone ? { milestone: input.milestone } : {}),
    ...(input.blockedBy.length ? { blockedBy: input.blockedBy.map((b) => fullItemKey(b, project.key)) } : {}),
    ...(input.details ? { details: input.details } : {}),
    ...(input.priority === undefined ? {} : { priority: input.priority }),
    ...(input.tags?.length ? { tags: input.tags } : {}),
    ...placeOf(input, project.key),
  });
  const blocked = item.links?.blockedBy?.length ? `, blocked by ${item.links.blockedBy.map((b) => b.key ?? b.id).join(", ")}` : "";
  return [`added ${item.key ?? item.id} to ${project.name} in ${item.status}${item.milestone ? ` (${item.milestone})` : ""}${blocked}: ${item.title}`];
}

/** A ref in one line of text; an artifact by its key and title, or its id and that it is not here. */
function refText(ref: Ref, pr?: PrStatus): string {
  const target = ref.artifact ? `${ref.artifact.key ?? ref.artifact.id} ${ref.artifact.title}` : `${ref.target}${ref.type === "artifact" ? ", not on this machine" : ""}`;
  return `${ref.type} ${target}${ref.label ? ` (${ref.label})` : ""}${pr ? `  [${pr.state}${pr.checks ? `, checks ${pr.checks}` : ""}]` : ""}`;
}

export function formatNext(project: Project, next: NextResult, milestone?: string | null, forProgram = false): string[] {
  const passed = [next.skippedBlocked && `${next.skippedBlocked} blocked`, next.skippedClaimed && `${next.skippedClaimed} claimed by others`].filter(Boolean);
  const skipped = passed.length ? ` (skipped ${passed.join(", ")})` : "";
  const item = next.item;
  const scope = milestone === undefined ? "" : milestone === null ? " without a milestone" : ` in milestone ${milestone}`;
  const news = newsLines(project, next.projectMessages, forProgram);
  if (!item) return [`nothing to pick up in ${project.name}: no unblocked items${scope} in active or backlog columns${skipped}`, ...news];
  const lines = [`${item.title}  [${item.status}]  ${item.key ?? item.id}${skipped}`];
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`].filter(Boolean);
  if (meta.length) lines.push(`  ${meta.join(" · ")}`);
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`), "");
  for (const ref of item.refs) lines.push(`  ref      ${refText(ref)}`);
  for (const b of item.links.blockedBy) lines.push(`  blocker  ${b.key ?? b.id} ${b.title} [${b.status}]`);
  lines.push(...reviewsLine(item), ...pickedUp(item, forProgram), ...news);
  return lines;
}

/** `milestone` keeps to one milestone; `null` asks for items without one. An item claimed for this worktree is yours, not passed over. */
export async function nextItem(port: number, cwd: string, milestone?: string | null, json = false, named?: string, forProgram = false): Promise<string[]> {
  const project = await contextProject(port, cwd, named, PROJECT_HINT);
  const filter = milestone === undefined ? "" : `&milestone=${q(milestone ?? "")}`;
  const next = await api<NextResult>(port, "GET", `/projects/${q(project.id)}/next?claimant=${q(await claimant(port, cwd))}${filter}`);
  if (json) return [JSON.stringify({ item: next.item && itemJson(next.item, project), skippedBlocked: next.skippedBlocked, skippedClaimed: next.skippedClaimed, ...newsJson(next) })];
  return formatNext(project, next, milestone, forProgram);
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

/** Lists the TODO and FIXME comments of the project named, or the one containing `cwd`; `add` creates items for the new ones. */
export async function scanTodos(port: number, cwd: string, add: boolean, named?: string): Promise<string[]> {
  const project = await contextProject(port, cwd, named, PROJECT_HINT);
  return formatTodos(project, await api<TodoScan>(port, "POST", `/projects/${q(project.id)}/scan-todos`, { add }), add);
}

/** Markdown for one project: by key, name or id, else the project containing `cwd`. Falls back to a read-only snapshot. */
export async function exportProject(port: number, home: string, cwd: string, key?: string): Promise<string> {
  if (await health(port)) {
    const project = await contextProject(port, cwd, key, "; name one: slate export <project>");
    return apiText(port, `/projects/${q(project.id)}/export.md`);
  }
  return withSnapshot(home, (services) => {
    const project = key ? projectNamed(services.projects.list({ includeArchived: true }), key) : services.projects.require({ cwd });
    return services.export.project(project.id);
  });
}

/** After an export was written to a file: if that is the project's roadmap file, the server learns that it holds the board. */
export async function exportWritten(port: number, cwd: string, key?: string): Promise<void> {
  try {
    if (await health(port)) await api(port, "GET", `/projects/${q((await contextProject(port, cwd, key)).id)}/roadmap-file`);
  } catch {
    // The file is written; the server finds out at the project's next change.
  }
}

export interface ImportFlags {
  project?: string;
  dryRun: boolean;
  prune: boolean;
  force: boolean;
}

/** Applies a board file to one project: by key, name or id, else the project containing `cwd`. */
export async function importProject(port: number, cwd: string, markdown: string, flags: ImportFlags): Promise<{ project: Project; result: ImportResult }> {
  const project = await contextProject(port, cwd, flags.project, PROJECT_HINT);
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
export async function startItem(port: number, cwd: string, ref: string, git: Runner = run, forProgram = false): Promise<string[]> {
  // Only a bare number needs a project here to be read.
  if (/^\d+$/.test(ref.trim())) await contextProject(port, cwd);
  const { item, project } = await itemFor(port, cwd, ref);
  if (project.noRepository) {
    throw new Error(`${label(item)} is in ${project.name}, which has no repository to make a branch in; to begin it: slate mv ${label(item)} <column>, or slate claim ${label(item)}`);
  }
  if ((await contextProject(port, cwd)).id !== project.id) throw new Error(`${item.key ?? item.id} is in another project; run slate start from that project's directory`);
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
  const top = await claimant(port, cwd, git);
  const { projectMessages } = await api<ItemDetail>(port, "POST", `/items/${q(item.id)}/claim`, { by: top, force: true });
  return [`started ${item.key ?? item.id} on ${branch}${moved}: ${item.title}`, ...reviewsLine(item), ...pickedUp(item, forProgram), ...newsLines(project, projectMessages, forProgram)];
}

/** The item the cwd's branch names (`slate/<key>-…`), or a line saying there is none. */
export async function currentItem(port: number, cwd: string, json = false): Promise<string[]> {
  const ctx = await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`);
  if (json) return [JSON.stringify(ctx.item && { key: ctx.item.key, id: ctx.item.id, title: ctx.item.title, status: ctx.item.status })];
  if (!ctx.item) {
    const where = ctx.branch ? `branch ${ctx.branch} names no item` : "not on a branch";
    return [`no current item: ${where}${ctx.project ? "; start one with slate start <item>" : ""}`];
  }
  // The column's label ("In motion"), as people read it on the board.
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q(ctx.item.projectId)}`);
  const column = project.statuses.find((s) => s.key === ctx.item!.status)?.label ?? ctx.item.status;
  return [`${ctx.item.key ?? ctx.item.id}  ${ctx.item.title}  [${column}]`];
}

/** A commit as its sha: `HEAD`, a tag or a branch is resolved in the cwd's repository. */
export async function commitSha(cwd: string, commit: string, git: Runner = run): Promise<string> {
  if (/^[0-9a-f]{4,64}$/i.test(commit)) return commit;
  const resolved = await git("git", ["-C", cwd, "rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
  if (resolved.code !== 0) throw new Error(`${commit} is not a commit in ${cwd}`);
  return resolved.stdout.trim();
}

/** The item `ref` names (key, bare number, id), or with no ref the item the cwd's branch names. */
export async function itemFor(port: number, cwd: string, ref?: string): Promise<{ item: ItemDetail; project: ProjectDetail }> {
  // A key or an id names an item from anywhere; only a bare number or no item needs a project here.
  const ctx = ref === undefined ? await api<Context>(port, "GET", `/context?cwd=${q(cwd)}`) : await contextOrNone(port, cwd);
  if (ref === undefined) {
    if (!ctx?.item) throw new Error(`no item given and ${ctx?.branch ? `branch ${ctx.branch} names none` : "no branch"}; pass a key, or slate start <item>`);
    ref = ctx.item.id;
  }
  const item = await api<ItemDetail>(port, "GET", `/items/${q(fullItemKey(ref, ctx?.project?.key))}`);
  const project = await api<ProjectDetail>(port, "GET", `/projects/${q(item.projectId)}`);
  return { item, project };
}

/** A column by key or label, any case. */
export function statusNamed(statuses: Status[], name: string): Status {
  const wanted = name.trim().toLowerCase();
  const found = statuses.find((s) => s.key === wanted || s.label.toLowerCase() === wanted);
  if (!found) throw new Error(`no column '${name}'; columns: ${statuses.map((s) => s.key).join(", ")}`);
  return found;
}

export const label = (item: { key: string | null; id: string }) => item.key ?? item.id;

/** An item for `--json`: what it says, without the fields that are empty. */
export function itemJson(item: ItemDetail, project: Project) {
  const linked = (list: ItemDetail["links"]["blocks"]) => list.map((l) => ({ key: label(l), title: l.title, status: l.status, done: l.done }));
  return {
    key: item.key,
    id: item.id,
    title: item.title,
    status: item.status,
    project: project.key ?? project.name,
    revision: item.revision,
    updatedAt: item.updatedAt,
    ...said({
      milestone: item.milestone,
      priority: item.priority || null,
      tags: item.tags,
      blocked: item.blocked,
      claim: item.claim,
      completedAt: item.completedAt,
      checklist: item.checklist,
      thread: item.thread && briefThread(item.thread, true),
      reviews: item.reviews && briefReviews(item.reviews),
      details: item.details,
      refs: item.refs.map((r) => ({ id: r.id, type: r.type, target: r.artifact?.key ?? r.target, ...said({ label: r.label, title: r.artifact?.title }) })),
      blockedBy: linked(item.links.blockedBy),
      blocks: linked(item.links.blocks),
      relates: linked(item.links.relates),
    }),
  };
}

/** What is current of the messages on the project, for `--json`. */
const newsJson = ({ projectMessages }: Pick<Board, "projectMessages">) => (projectMessages ? { projectMessages: briefNews(projectMessages) } : {});

/** `slate ls`: the project named, else the cwd's, column by column; done columns only with `all`. */
export async function listItems(port: number, cwd: string, options: { all?: boolean; status?: string; milestone?: string; json?: boolean; project?: string; forProgram?: boolean } = {}): Promise<string[]> {
  const project = await contextProject(port, cwd, options.project, PROJECT_HINT);
  const read = (done: boolean) => api<Board>(port, "GET", `/projects/${q(project.id)}/board?includeDone=${done}`);
  let board = await read(options.all === true);
  const only = options.status ? board.columns.find((c) => c.key === statusNamed(board.columns, options.status!).key)! : null;
  // Done items can be many: only when theirs is the column asked for.
  if (only?.kind === "done" && !options.all) board = await read(true);
  const columns = only && [only.key];
  if (options.json) {
    const inMilestone = (i: Board["columns"][number]["items"][number]) => !options.milestone || (i.milestone ?? "").toLowerCase() === options.milestone.toLowerCase();
    const shown = board.columns
      .filter((c) => !columns || columns.includes(c.key))
      .map((c) => {
        const column = { key: c.key, label: c.label, kind: c.kind };
        if (c.kind === "done" && !options.all && !columns) return { ...column, count: c.count };
        const items = c.items.filter(inMilestone).map((i) => ({
          key: label(i),
          title: i.title,
          ...said({ milestone: i.milestone, priority: i.priority || null, tags: i.tags, blocked: i.blocked, claimedBy: i.claim?.by, refs: i.refCount || null, checklist: i.checklist, openQuestions: i.openQuestions, openFindings: i.openFindings }),
        }));
        return { ...column, count: items.length, items };
      });
    return [JSON.stringify({ project: { key: project.key, name: project.name }, columns: shown, ...newsJson(board) })];
  }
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
      const meta = [i.checklist && `${i.checklist.done}/${i.checklist.total}`, i.milestone, i.blocked && "blocked", i.openQuestions && `${i.openQuestions} open question${i.openQuestions === 1 ? "" : "s"}`, i.openFindings && `${i.openFindings} open finding${i.openFindings === 1 ? "" : "s"}`, i.priority === 3 && "high"].filter(Boolean).join(" · ");
      lines.push(`  ${label(i).padEnd(9)} ${i.title}${meta ? `  [${meta}]` : ""}`);
    }
  }
  lines.push(...newsLines(project, board.projectMessages, options.forProgram));
  return lines;
}

/** `slate show [item]`: one item in full, its commits included. */
export async function showItem(port: number, cwd: string, ref?: string, json = false, forProgram = false): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const status = project.statuses.find((s) => s.key === item.status);
  const [commits, prs] = await Promise.all([
    api<ItemCommit[]>(port, "GET", `/items/${q(item.id)}/commits`),
    // What is known of its pull requests now: GitHub is asked behind the answer.
    item.refs.some((r) => r.type === "pr") ? api<ItemPrs>(port, "GET", `/items/${q(item.id)}/prs`) : { refs: {}, pending: false } as ItemPrs,
  ]);
  if (json) {
    const rows = commits.map((c) => ({ sha: c.sha, subject: c.subject, date: c.date, source: c.source, ...(c.projectId === item.projectId ? {} : { project: c.projectName }) }));
    return [JSON.stringify({ ...itemJson(item, project), ...said({ commits: rows, prs: item.refs.flatMap((r) => (prs.refs[r.id] ? [{ ref: r.target, ...prs.refs[r.id] }] : [])), prsPending: prs.pending }) })];
  }
  const meta = [item.milestone && `milestone ${item.milestone}`, item.priority && `priority ${item.priority}`, item.tags.length && `tags ${item.tags.join(", ")}`, item.claim && `claimed by ${item.claim.by}`, item.checklist && `checklist ${item.checklist.done}/${item.checklist.total}`].filter(Boolean);
  const lines = [`${label(item)}  ${item.title}`, `  ${status?.label ?? item.status} · ${project.name}${meta.length ? ` · ${meta.join(" · ")}` : ""}`];
  if (item.details) lines.push("", ...item.details.split("\n").map((l) => `  ${l}`));
  const section = (name: string, rows: string[]) => rows.length && lines.push("", `  ${name}`, ...rows.map((r) => `    ${r}`));
  section("refs", item.refs.filter((r) => r.type !== "commit").map((r) => refText(r, prs.refs[r.id])));
  section("blocked by", item.links.blockedBy.map((b) => `${label(b)} ${b.title}${b.done ? " (done)" : ""}`));
  section("blocks", item.links.blocks.map((b) => `${label(b)} ${b.title}`));
  section("related", item.links.relates.map((b) => `${label(b)} ${b.title}`));
  section("commits", commits.map((c) => `${c.shortSha} ${c.subject} (${c.date.slice(0, 10)}${c.projectId === item.projectId ? "" : `, ${c.projectName}`})`));
  lines.push(...reviewsLine(item), ...pickedUp(item, forProgram));
  return lines;
}

/** `slate mv <item> <column>`: a column by key or label, at its bottom unless placed. */
export async function moveItem(port: number, cwd: string, ref: string, column: string, place: Place = {}): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const to = statusNamed(project.statuses, column);
  const { warning } = await api<ItemDetail>(port, "POST", `/items/${q(item.id)}/move`, { status: to.key, ...placeOf(place, project.key), expectedRevision: item.revision });
  return [`moved ${label(item)} to ${to.label}: ${item.title}`, ...(warning ? [`  ${warning}`] : [])];
}

/**
 * `slate done [item] [--commit <sha>|HEAD]`: the item (else the branch's) to the first done column. With
 * a commit, it is checked against the workspace's repositories and attached, as move_item's commit does.
 */
export async function doneItem(port: number, cwd: string, ref?: string, commit?: string, git: Runner = run): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, ref);
  const done = project.statuses.find((s) => s.kind === "done");
  if (!done) throw new Error(`${project.name} has no done column`);
  const sha = commit === undefined ? undefined : await commitSha(cwd, commit, git);
  const { warning } = await api<ItemDetail>(port, "POST", `/items/${q(item.id)}/move`, { status: done.key, ...(sha ? { commit: sha } : {}), expectedRevision: item.revision });
  return [`done ${label(item)}${sha ? ` with ${sha.slice(0, 7)}` : ""}: ${item.title}`, ...(warning ? [`  ${warning}`] : [])];
}
