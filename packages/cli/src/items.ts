import { statSync } from "node:fs";
import path from "node:path";
import type { Checklist, Item, ItemDetail, LinkKind, Overview, Ref, RefType, StatusKind, WorkspaceWithCounts } from "@slate/core";
import { type BriefItem, briefItem, briefOverview } from "@slate/mcp/brief";
import { ApiError, api } from "./http.js";
import { type Runner, run } from "./run.js";
import { byNameOrId, claimant, commitSha, contextOrNone, contextProject, fullArtifactKey, itemFor, label, statusNamed } from "./client.js";
import { newsLines } from "./thread.js";

// The daily work on items beyond what `slate start`, `mv` and `done` cover: find, edit, claim, link, refs.

const q = encodeURIComponent;

export const SEARCH_LIMIT = 50;

export interface SearchOptions {
  query: string;
  /** Every project, not only the cwd's. */
  allProjects: boolean;
  /** Only this one (key, name or id), wherever the cwd is. */
  project?: string;
  /** Every project of this workspace (name or id). */
  workspace?: string;
  /** Done items too. */
  all: boolean;
  status?: string;
  milestone?: string;
  tag?: string;
  limit?: number;
  json?: boolean;
}

/** Whether the text is an item's key, not just shaped like one (utf-8). */
async function isItemKey(port: number, text: string): Promise<boolean> {
  return /^[a-z]{2,5}-\d+$/i.test(text) && isItem(port, text);
}

/** Whether an item goes by this key or id. */
function isItem(port: number, text: string): Promise<boolean> {
  return api(port, "GET", `/items/${q(text)}`).then(
    () => true,
    (err: unknown) => {
      if (err instanceof ApiError && err.status < 500) return false;
      throw err;
    },
  );
}

/** `slate search <text>`: like search_items, the project named, else the cwd's unless it is in none, `allProjects`, or the text is an item's key. */
export async function searchItems(port: number, cwd: string, options: SearchOptions): Promise<string[]> {
  const text = options.query.trim();
  const limit = options.limit ?? SEARCH_LIMIT;
  const here = options.project !== undefined ? await contextProject(port, cwd, options.project) : options.allProjects || options.workspace !== undefined || (await isItemKey(port, text)) ? null : ((await contextOrNone(port, cwd))?.project ?? null);
  let status = options.status;
  if (status && here) status = statusNamed((await api<{ statuses: Parameters<typeof statusNamed>[0] }>(port, "GET", `/projects/${q(here.id)}`)).statuses, status).key;
  // Each project has its own columns, so across them only a key means something.
  else if (status && !/^[a-z][a-z0-9_-]*$/.test(status)) throw new Error(`--status takes a column's key (from slate ls --json), not its label, when the search is not of one project`);
  const params = new URLSearchParams({ q: text, limit: String(limit + 1) });
  if (here) params.set("projectId", here.id);
  const space = options.workspace === undefined ? null : byNameOrId(await api<WorkspaceWithCounts[]>(port, "GET", "/workspaces"), options.workspace, "workspace");
  if (space) params.set("workspaceId", space.id);
  if (status) params.set("status", status);
  if (options.milestone) params.set("milestone", options.milestone);
  if (options.tag) params.set("tag", options.tag);
  if (options.all) params.set("includeDone", "true");
  const hits = await api<Item[]>(port, "GET", `/items?${params}`);
  const items = hits.slice(0, limit).map((item) => briefItem(item, text));
  const more = hits.length > limit;
  if (options.json) return [JSON.stringify({ items, more })];
  const where = here?.name ?? (space ? `workspace ${space.name}` : "every project");
  if (items.length === 0) return [`no items match '${text}' in ${where}${options.all || status ? "" : " (done items left out; --all includes them)"}`];
  const lines = items.flatMap(formatHit);
  if (more) lines.push(`the first ${limit} in ${where}; --limit <n> shows more`);
  return lines;
}

function formatHit(item: BriefItem): string[] {
  const meta = [item.status, item.milestone, item.priority === 3 && "high", item.claimedBy && `claimed by ${item.claimedBy}`].filter(Boolean).join(" · ");
  return [`${(item.key ?? item.id ?? "").padEnd(9)} ${item.title}  [${meta}]`, ...(item.snippet ? [`          ${item.snippet}`] : [])];
}

export interface EditOptions {
  item?: string;
  title?: string;
  /** Empty clears them. */
  details?: string;
  /** `null` clears it. */
  milestone?: string | null;
  priority?: number;
  /** Replaces them all; empty clears them. */
  tags?: string[];
  /** The revision the edit was made from (`slate show --json`): refused when the item has changed since. */
  expect?: number;
}

/** `slate edit [item]`: only the fields given change. */
export async function editItem(port: number, cwd: string, options: EditOptions): Promise<string[]> {
  const { item } = await itemFor(port, cwd, options.item);
  const { item: _, expect, details, ...fields } = options;
  const changes = { ...fields, ...(details === undefined ? {} : { details: details === "" ? null : details }) };
  const edited = await api<ItemDetail>(port, "PATCH", `/items/${q(item.id)}`, { ...changes, expectedRevision: expect ?? item.revision });
  return [`edited ${label(edited)} (${Object.keys(changes).join(", ")}), revision ${edited.revision}: ${edited.title}`];
}

/** `slate tick [item] <point>`, and `untick`; without a point, the item's points as they are. */
export async function tickItem(port: number, cwd: string, options: { item?: string; point?: string; under?: string; done: boolean }): Promise<string[]> {
  // One word alone may be an item's id, which only the server can tell from a point of the branch's item ("Migrations").
  if (options.item === undefined && options.under === undefined && options.point !== undefined && /^[\w-]{10}$/.test(options.point) && (await isItem(port, options.point))) {
    if (!options.done) throw new Error(`which point of ${options.point}? slate untick ${options.point} <point>`);
    options = { item: options.point, done: true };
  }
  const { item } = await itemFor(port, cwd, options.item);
  const at = `/items/${q(item.id)}/checklist`;
  if (options.point === undefined) {
    const list = await api<Checklist>(port, "GET", at);
    if (list.total === 0) return [`${label(list)} has no checklist: ${list.title}`];
    const lines: string[] = [];
    let under: string | undefined;
    for (const p of list.points) {
      if (p.under.at(-1) !== under) lines.push(`  ${(under = p.under.at(-1)) ?? ""}`.trimEnd());
      lines.push(`  [${p.done ? "x" : " "}] ${p.text}`);
    }
    return [`${label(list)}  ${list.done}/${list.total}  ${list.title}`, ...lines];
  }
  const list = await api<Checklist>(port, "POST", at, { text: options.point, under: options.under, done: options.done });
  return [`${options.done ? "ticked" : "unticked"} “${options.point}” in ${label(list)}, ${list.done}/${list.total}: ${list.title}`];
}

/** `slate claim [item]`: for this worktree unless `by` names someone, so `slate next` elsewhere passes it over. */
export async function claimItem(port: number, cwd: string, options: { item?: string; by?: string; minutes?: number; force: boolean; forProgram?: boolean }): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, options.item);
  const by = options.by ?? (await claimant(port, cwd));
  const claimed = await api<ItemDetail>(port, "POST", `/items/${q(item.id)}/claim`, { by, minutes: options.minutes, force: options.force }).catch((err: unknown) => {
    throw err instanceof ApiError && err.code === "claimed" ? new Error(`${err.message}; --force takes it over`) : err;
  });
  return [`claimed ${label(claimed)} for ${by} until ${claimed.claim!.until}: ${claimed.title}`, ...newsLines(project, claimed.projectMessages, options.forProgram)];
}

/** `slate release [item]`: only the holder may, unless `force`. */
export async function releaseItem(port: number, cwd: string, options: { item?: string; by?: string; force: boolean }): Promise<string[]> {
  const { item } = await itemFor(port, cwd, options.item);
  if (!item.claim) return [`${label(item)} is not claimed: ${item.title}`];
  await api(port, "POST", `/items/${q(item.id)}/release`, { by: options.by ?? (await claimant(port, cwd)), force: options.force }).catch((err: unknown) => {
    throw err instanceof ApiError && err.code === "claimed" ? new Error(`the claim on ${label(item)} belongs to ${item.claim!.by}; --force drops it`) : err;
  });
  return [`released ${label(item)}: ${item.title}`];
}

export type LinkWord = "blocks" | "blocked-by" | "relates";

/** `slate link <item> blocks|blocked-by|relates <item>`, and `unlink` the same. */
export async function linkItems(port: number, cwd: string, options: { from: string; kind: LinkWord; to: string; remove: boolean }): Promise<string[]> {
  const [{ item: a }, { item: b }] = await Promise.all([itemFor(port, cwd, options.from), itemFor(port, cwd, options.to)]);
  const [from, to] = options.kind === "blocked-by" ? [b, a] : [a, b];
  const kind: LinkKind = options.kind === "relates" ? "relates" : "blocks";
  const said = `${label(from)} ${kind === "relates" ? "relates to" : "blocks"} ${label(to)}`;
  if (options.remove) {
    try {
      await api(port, "DELETE", `/items/${q(from.id)}/links/${q(to.id)}/${kind}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) throw new Error(`no such link: ${said}`);
      throw err;
    }
    return [`unlinked: ${said}`];
  }
  await api(port, "POST", `/items/${q(from.id)}/links`, { toId: to.id, kind }).catch((err: unknown) => {
    throw err instanceof ApiError && err.code === "link_cycle" ? new Error(`${said} would make a cycle: ${label(to)} already blocks ${label(from)}, directly or through others`) : err;
  });
  return [`linked: ${said}`];
}

const LINES = /#L\d[^#/]*$/;
const isFile = (target: string, cwd: string) => statSync(path.resolve(cwd, target.replace(LINES, "")), { throwIfNoEntry: false })?.isFile() ?? false;

/** What a ref target is when no --type says: a URL, a pull request, an artifact's key, a commit, else a file. */
export function refTypeOf(target: string, cwd: string): RefType {
  if (/^https?:\/\//i.test(target)) return /\/pull\/\d+\/?$/.test(target) ? "pr" : "url";
  if (/^#\d+$/.test(target)) return "pr";
  if (isFile(target, cwd)) return "file";
  if (/^([a-z]{2,5}-)?a\d+$/i.test(target)) return "artifact";
  return /^[0-9a-f]{7,64}$/i.test(target) ? "commit" : "file";
}

/**
 * The path in the project's folder of a file given from the cwd. In another worktree of the project's repository, inside
 * its folder (.claude/worktrees/x) or beside it, that is the same file in the project's own checkout.
 */
async function projectFile(target: string, cwd: string, projectPath: string, git: Runner): Promise<string> {
  const file = target.replace(LINES, "");
  const lines = target.slice(file.length);
  const abs = path.resolve(cwd, file);
  const repo = async (dir: string) => {
    const out = await git("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
    const [top, common] = out.stdout.trim().split("\n");
    return out.code === 0 && top && common ? { top, common } : null;
  };
  const [here, there] = await Promise.all([repo(cwd), repo(projectPath)]);
  if (here && there && here.common === there.common && here.top !== there.top) {
    const inside = path.relative(here.top, abs);
    if (inside !== ".." && !inside.startsWith(`..${path.sep}`)) return path.join(there.top, inside) + lines;
  }
  return abs + lines;
}

/** Whose artifact a bare `A3` is: the cwd's project's, else the item's. */
const artifactHome = async (port: number, cwd: string, own: { key: string | null }) => (await contextOrNone(port, cwd))?.project?.key ?? own.key;

/** `slate ref add [item] <target>`: a file is given from the cwd, an artifact as `A3` in the cwd's project; `HEAD` and the like with --type commit. */
export async function addRef(port: number, cwd: string, options: { item?: string; target: string; type?: RefType; label?: string }, git: Runner = run): Promise<string[]> {
  const { item, project } = await itemFor(port, cwd, options.item);
  const type = options.type ?? refTypeOf(options.target, cwd);
  let target = options.target;
  // Only a guess is checked: --type file may name one still to be written.
  if (type === "file" && !options.type && !isFile(target, cwd)) throw new Error(`no file '${target}' here; --type says what it is (file, url, commit, pr or artifact)`);
  if (type === "commit") target = await commitSha(cwd, target, git);
  if (type === "artifact") target = fullArtifactKey(target, await artifactHome(port, cwd, project));
  if (type === "file") target = await projectFile(target, cwd, project.path, git);
  const ref = await api<Ref>(port, "POST", `/items/${q(item.id)}/refs`, { type, target, ...(options.label ? { label: options.label } : {}) });
  return [`attached ${ref.type} ${refName(ref)} to ${label(item)}: ${item.title}`];
}

const refName = (ref: Ref) => (ref.artifact ? `${ref.artifact.key ?? ref.artifact.id}` : ref.target);

/** The ref `ref rm` and `ref show` name: by its id or its target as shown, else as `ref add` takes it (a file from the cwd, `A3`, `#12`, a commit's first characters). */
export async function findRef(port: number, cwd: string, options: { item?: string; ref: string }, git: Runner = run): Promise<{ item: ItemDetail; ref: Ref }> {
  const { item, project } = await itemFor(port, cwd, options.item);
  const wanted = options.ref.toLowerCase();
  const key = fullArtifactKey(options.ref, await artifactHome(port, cwd, project)).toUpperCase();
  const file = path.relative(project.path, await projectFile(options.ref, cwd, project.path, git)).split(path.sep).join("/");
  const ways: ((r: Ref) => boolean)[] = [
    (r) => r.id === options.ref,
    // A file as it is stored and as it is from the cwd may be two refs: neither is the likelier one.
    (r) => r.target === options.ref || r.target === wanted || (r.type === "file" && r.target === file),
    (r) =>
      (r.type === "pr" && `#${r.target}` === options.ref) ||
      (r.type === "commit" && /^[0-9a-f]{7,}$/.test(wanted) && (r.target.startsWith(wanted) || wanted.startsWith(r.target))) ||
      (r.type === "artifact" && r.artifact?.key === key),
  ];
  // The most exact way that names one decides.
  const found = ways.map((way) => item.refs.filter(way)).find((list) => list.length > 0) ?? [];
  if (found.length === 0) {
    const has = item.refs.length ? `its refs: ${item.refs.map(refName).join(", ")}` : "it has none";
    throw new Error(`no ref '${options.ref}' on ${label(item)}; ${has}`);
  }
  if (found.length > 1) throw new Error(`${found.length} refs of ${label(item)} are '${options.ref}'; name one by id: ${found.map((r) => `${r.id} (${r.type} ${refName(r)}${r.label ? `, ${r.label}` : ""})`).join(", ")}`);
  return { item, ref: found[0]! };
}

/** `slate ref rm [item] <ref>`. */
export async function removeRef(port: number, cwd: string, options: { item?: string; ref: string }, git: Runner = run): Promise<string[]> {
  const { item, ref } = await findRef(port, cwd, options, git);
  await api(port, "DELETE", `/items/${q(item.id)}/refs/${q(ref.id)}`);
  return [`removed ${ref.type} ${refName(ref)} from ${label(item)}: ${item.title}`];
}

/** `slate overview`: every project's counts and next item, archived projects left out. */
export async function overview(port: number, json = false): Promise<string[]> {
  const all = await api<Overview>(port, "GET", "/overview");
  if (json) return [JSON.stringify(briefOverview(all))];
  const words: [StatusKind, string][] = [["active", "active"], ["review", "in review"], ["backlog", "backlog"], ["done", "done"]];
  const lines: string[] = [];
  for (const w of all.workspaces) {
    const projects = w.projects.filter((p) => !p.archived);
    lines.push(`${w.name}  ${w.rootPath}`);
    if (projects.length === 0) lines.push("  no projects");
    for (const p of projects) {
      const counts = words.filter(([kind]) => p.counts[kind] > 0).map(([kind, word]) => `${p.counts[kind]} ${word}`);
      if (p.blocked > 0) counts.push(`${p.blocked} blocked`);
      lines.push(`  ${(p.key ?? "").padEnd(5)} ${p.name}  [${counts.join(" · ") || "empty"}]`);
      if (p.next) lines.push(`        next: ${p.next.title}`);
    }
  }
  return lines.length ? lines : ["no workspaces; make one with slate ws add <name> <path>"];
}
