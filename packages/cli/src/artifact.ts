import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Artifact, type ArtifactAuthor, type ArtifactKind, type ArtifactRevision, type ArtifactSummary, MAX_SITE_BYTES, PDF_LIMIT_MS, type Project, type Services, expandHome, siteFileContent } from "@slate/core";
import { ARTIFACT_GUIDES } from "@slate/mcp/guide";
import { said } from "@slate/mcp/brief";
import { api, apiFile } from "./http.js";
import { contextOrNone, contextProject, fullArtifactKey, fullItemKey, itemFor, label } from "./client.js";
import { type Sure, sure } from "./confirm.js";
import { time } from "./thread.js";

const q = encodeURIComponent;

/** The text of a file (from `cwd`), or of stdin for `-`. */
export async function readInput(file: string, cwd: string, stdin: AsyncIterable<Uint8Array> = process.stdin): Promise<string> {
  if (file !== "-") return readBytes(file, cwd).toString("utf8");
  const chunks: Uint8Array[] = [];
  for await (const chunk of stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** The text, unless there is none: what was piped in failed, more often than somebody meant to empty it. */
export function someText(text: string, message: string): string {
  if (text.trim() === "") throw new Error(message);
  return text;
}

function readBytes(file: string, cwd: string): Buffer {
  const at = path.resolve(cwd, file);
  const stat = statSync(at, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${file} does not exist`);
  if (!stat.isFile()) throw new Error(`${file} is not a file`);
  if (stat.size > MAX_SITE_BYTES) throw new Error(`${file} is ${stat.size} bytes; at most ${MAX_SITE_BYTES}`);
  return readFileSync(at);
}

/** An artifact as it is named: `A3` is the cwd's project's. */
async function artifactRef(port: number, cwd: string, ref: string): Promise<string> {
  return /^a\d{1,9}$/i.test(ref.trim()) ? fullArtifactKey(ref, (await contextOrNone(port, cwd))?.project?.key) : ref.trim();
}

/** The project named, else the one the cwd is in, or what to do when it is in none. */
const projectFor = (port: number, cwd: string, named?: string): Promise<Project> =>
  contextProject(port, cwd, named, "; pass --personal for your personal space, or name a project with --project <key>");

/** `--item`: a bare number is one of the project named (`--project`), and a key must be. */
async function itemIn(port: number, cwd: string, ref: string, named?: string) {
  if (named === undefined) return itemFor(port, cwd, ref);
  const project = await projectFor(port, cwd, named);
  const found = await itemFor(port, cwd, fullItemKey(ref, project.key));
  if (found.project.id !== project.id) throw new Error(`${label(found.item)} is in ${found.project.name}, not in ${project.name}`);
  return found;
}

const keyOf = (a: ArtifactSummary) => a.key ?? a.id;
const where = (port: number, a: ArtifactSummary) => (a.key ? `  http://127.0.0.1:${port}/${a.key.replace(/-A\d+$/, "")}/artifacts/${a.key}` : "");

/** `slate artifact ls`: the project's, or only those attached to one item. */
export async function listArtifacts(port: number, cwd: string, options: { item?: string; personal: boolean; project?: string; json?: boolean }): Promise<string[]> {
  let project: Pick<Project, "id" | "name"> | null;
  let item: string | undefined;
  if (options.item) {
    const found = await itemIn(port, cwd, options.item, options.project);
    project = found.project;
    item = found.item.id;
  } else project = options.personal ? (await api<{ project: Project | null }>(port, "GET", "/personal")).project : await projectFor(port, cwd, options.project);
  const list = project ? await api<ArtifactSummary[]>(port, "GET", `/projects/${q(project.id)}/artifacts${item ? `?itemId=${q(item)}` : ""}`) : [];
  if (options.json) {
    return [JSON.stringify(list.map((a) => ({ key: a.key, id: a.id, kind: a.kind, title: a.title, revision: a.revision, author: a.author, size: a.size, updatedAt: a.updatedAt, ...(a.item ? { item: a.item.key ?? a.item.id } : {}) })))];
  }
  if (list.length === 0) return [`no artifacts ${options.item ? `on ${options.item}` : `in ${project?.name ?? "your personal space"}`}`];
  return list.map((a) => `${keyOf(a).padEnd(9)} ${a.title}  [${a.kind} · revision ${a.revision} · ${a.updatedAt.slice(0, 10)}${a.item ? ` · ${a.item.key ?? a.item.id}` : ""}]`);
}

/** `slate artifact show <artifact>`: its content exactly, so it can go to a file and come back; with `json`, all there is to know. */
export async function showArtifact(port: number, cwd: string, options: { artifact: string; revision?: number; json?: boolean }): Promise<string> {
  const artifact = await api<Artifact>(port, "GET", `/artifacts/${q(await artifactRef(port, cwd, options.artifact))}${options.revision ? `?revision=${options.revision}` : ""}`);
  return options.json ? `${JSON.stringify(said(artifact))}\n` : artifact.content;
}

export interface ExportArtifactOptions {
  artifact: string;
  /** The file, or a folder to put it in (default: here), under its title. One ending in .pdf asks for a PDF. */
  output?: string;
  pdf: boolean;
  /** A design's frames as files, SVG and PNG, in a zip. */
  kit?: boolean;
  /** A design's chosen frames only, in its PDF or kit. */
  chosen: boolean;
  revision?: number;
  force: boolean;
}

/** `slate artifact export <artifact>`: the file the page's Download gives, or a PDF. */
export async function exportArtifactFile(port: number, cwd: string, options: ExportArtifactOptions): Promise<string[]> {
  const asked = path.resolve(cwd, options.output ?? ".");
  const pdf = options.pdf || /\.pdf$/i.test(asked);
  const folder = /[\\/]$/.test(options.output ?? "") || statSync(asked, { throwIfNoEntry: false })?.isDirectory();
  if (pdf && !folder && !["", ".pdf"].includes(path.extname(asked).toLowerCase())) throw new Error(`${asked} is not a PDF's name; end it in .pdf, or leave its extension out`);
  if (options.kit && !folder && !["", ".zip"].includes(path.extname(asked).toLowerCase())) throw new Error(`${asked} is not a zip's name; end it in .zip, or leave its extension out`);
  const exists = (target: string) => new Error(`${target} exists; pass --force to replace it`);
  // Before the PDF is made, which takes a while; in a folder its name is not known yet.
  const named = path.extname(asked) ? asked : `${asked}.pdf`;
  if (pdf && !folder && !options.force && statSync(named, { throwIfNoEntry: false })) throw exists(named);
  const query = new URLSearchParams({ ...(options.revision ? { revision: String(options.revision) } : {}), ...((pdf || options.kit) && options.chosen ? { frames: "chosen" } : {}) });
  const file = await apiFile(port, `/artifacts/${q(await artifactRef(port, cwd, options.artifact))}/${pdf ? "pdf" : options.kit ? "kit" : "download"}?${query}`, pdf || options.kit ? PDF_LIMIT_MS + 15_000 : undefined);
  const target = folder ? path.join(asked, file.name) : path.extname(asked) ? asked : asked + path.extname(file.name);
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    writeFileSync(target, file.body, { flag: options.force ? "w" : "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw exists(target);
    throw err;
  }
  // A frame's name in it may hold anything: a terminal's commands, line breaks, and marks that turn the text after them round.
  return [`wrote ${target}`, ...(file.note ? [file.note.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu, " ")] : [])];
}

export interface CreateArtifactOptions {
  title: string;
  /** A path, or `-` for stdin. */
  file: string;
  /** Default: html for an .html file, else markdown. */
  kind?: ArtifactKind;
  item?: string;
  personal: boolean;
  /** Its project (key, name or id), wherever the cwd is. */
  project?: string;
  note?: string;
}

/** `slate artifact create "title" <file|->`, in the project named, the cwd's (or its item's), or the personal space. */
export async function createArtifact(port: number, cwd: string, author: ArtifactAuthor, options: CreateArtifactOptions, read = readInput): Promise<string[]> {
  const content = someText(await read(options.file, cwd), `no text in ${options.file === "-" ? "stdin" : options.file}, so no artifact was created`);
  const on = options.item ? await itemIn(port, cwd, options.item, options.project) : null;
  const project = on?.project ?? (options.personal ? (await api<{ project: Project }>(port, "POST", "/personal")).project : await projectFor(port, cwd, options.project));
  const kind = options.kind ?? (/\.html?$/i.test(options.file) ? "html" : "markdown");
  const made = await api<Artifact>(port, "POST", `/projects/${q(project.id)}/artifacts`, {
    kind,
    title: options.title,
    content,
    author,
    ...(on ? { itemId: on.item.id } : {}),
    ...(options.note ? { note: options.note } : {}),
  });
  return [`created ${keyOf(made)} (${made.kind}) in ${project.name}${on ? ` on ${label(on.item)}` : ""}: ${made.title}`, where(port, made)].filter(Boolean);
}

export interface UpdateArtifactOptions {
  artifact: string;
  /** The whole new content: a path, or `-` for stdin. */
  file?: string;
  /** What `file` makes it, when that is another kind than it is. */
  kind?: ArtifactKind;
  /** A JSON list of `{ old, new }`. */
  edits?: string;
  /** A JSON list of ops (a sheet's, a design's or a site's). */
  ops?: string;
  title?: string;
  /** `null` detaches it. */
  item?: string | null;
  note?: string;
  expect?: number;
}

async function jsonList(file: string, cwd: string, what: string, read: typeof readInput): Promise<Record<string, unknown>[]> {
  let list: unknown;
  try {
    list = JSON.parse(await read(file, cwd));
  } catch (err) {
    if (err instanceof SyntaxError) throw new Error(`${what} is not JSON: ${err.message}`);
    throw err;
  }
  if (!Array.isArray(list) || list.some((x) => x === null || typeof x !== "object" || Array.isArray(x))) throw new Error(`${what} is a JSON list of objects; see slate artifact guide <kind>`);
  return list as Record<string, unknown>[];
}

/** `slate artifact update <artifact>`: new content, edits or ops, a title, the item it is on; the old content is kept as a revision. */
export async function updateArtifact(port: number, cwd: string, author: ArtifactAuthor, options: UpdateArtifactOptions, read = readInput): Promise<string[]> {
  const content = options.file === undefined ? undefined : someText(await read(options.file, cwd), "nothing was read, so the content is left as it is");
  const edits = options.edits === undefined ? undefined : await jsonList(options.edits, cwd, "--edits", read);
  // As over MCP, an op's content may come from a file.
  const ops =
    options.ops === undefined
      ? undefined
      : (await jsonList(options.ops, cwd, "--ops", read)).map((given) => {
          const { content_file: file, ...op } = given;
          if (typeof file !== "string" || !["add_frame", "update_frame", "put_file"].includes(String(op.op))) return given;
          const bytes = readBytes(expandHome(file), cwd);
          return { ...op, content: op.op === "put_file" ? siteFileContent(path.basename(file), bytes) : bytes.toString("utf8") };
        });
  const itemId = options.item ? (await itemFor(port, cwd, options.item)).item.id : options.item;
  const updated = await api<Artifact>(port, "PATCH", `/artifacts/${q(await artifactRef(port, cwd, options.artifact))}`, {
    kind: options.kind,
    content,
    edits,
    ops,
    itemId,
    author,
    title: options.title,
    note: options.note,
    expectedRevision: options.expect,
  });
  return [`updated ${keyOf(updated)}, revision ${updated.revision}: ${updated.title}`, where(port, updated)].filter(Boolean);
}

/** `slate artifact revisions <artifact>`: the ones kept, newest first. */
export async function listRevisions(port: number, cwd: string, options: { artifact: string; json?: boolean }): Promise<string[]> {
  const list = await api<ArtifactRevision[]>(port, "GET", `/artifacts/${q(await artifactRef(port, cwd, options.artifact))}/revisions`);
  if (options.json) return [JSON.stringify(list.map(said))];
  return list.map((r) => `${String(r.revision).padStart(4)}  ${time(r.createdAt)}  ${r.author === "user" ? "you" : "an agent"}  ${r.title}  [${r.kind}]${r.note ? `  ${r.note}` : ""}`);
}

/** `slate artifact restore <artifact> <revision>`: what it was then, as a new revision. */
export async function restoreRevision(port: number, cwd: string, author: ArtifactAuthor, options: { artifact: string; revision: number }): Promise<string[]> {
  const now = await api<Artifact>(port, "POST", `/artifacts/${q(await artifactRef(port, cwd, options.artifact))}/restore`, { revision: options.revision, author });
  return [`${keyOf(now)} is as it was at revision ${options.revision}, now revision ${now.revision}: ${now.title}`, where(port, now)].filter(Boolean);
}

/** `slate artifact mv <artifact> <project>`, or into the personal space: it gets a new key there, and the old one still opens it. */
export async function moveArtifact(port: number, cwd: string, options: { artifact: string; project?: string; personal: boolean; item?: string }): Promise<string[]> {
  const ref = await artifactRef(port, cwd, options.artifact);
  const before = await api<Artifact>(port, "GET", `/artifacts/${q(ref)}`);
  const to = options.personal ? (await api<{ project: Project }>(port, "POST", "/personal")).project : await projectFor(port, cwd, options.project);
  const on = options.item === undefined ? null : await itemIn(port, cwd, options.item, to.id);
  if (before.projectId === to.id && !on) return [`${keyOf(before)} is in ${to.name} already: ${before.title}`];
  const moved = await api<Artifact>(port, "POST", `/artifacts/${q(before.id)}/move`, { projectId: to.id, ...(on ? { itemId: on.item.id } : {}) });
  return [`${keyOf(before)} is now ${keyOf(moved)} in ${to.name}${on ? ` on ${label(on.item)}` : ""}: ${moved.title}`, where(port, moved)].filter(Boolean);
}

/** `slate artifact rm <artifact>`, with its revisions. */
export async function removeArtifact(port: number, cwd: string, ref: string, asked: Sure): Promise<string[]> {
  const artifact = await api<Artifact>(port, "GET", `/artifacts/${q(await artifactRef(port, cwd, ref))}`);
  await sure(asked, `${keyOf(artifact)} "${artifact.title}" with its revisions`);
  await api(port, "DELETE", `/artifacts/${q(artifact.id)}`);
  return [`deleted ${keyOf(artifact)}: ${artifact.title}`];
}

/** `slate artifact focus`: the design frame open in the page, as get_focus gives it. */
export async function showFocus(port: number, json = false): Promise<string[]> {
  const { focus } = await api<{ focus: ReturnType<Services["artifacts"]["focused"]> }>(port, "GET", "/focus");
  if (json) {
    const { last_selection: last, ...now } = focus ?? {};
    return [JSON.stringify(focus ? said({ ...now, lastSelection: last }) : null)];
  }
  if (!focus) return ["no design frame is open in slate"];
  const shape = focus.selection ?? focus.last_selection;
  return [
    `${keyOf(focus.artifact)}  ${focus.artifact.title}`,
    `  frame ${focus.frame.id}  ${focus.frame.name}  [${focus.frame.kind} · ${focus.frame.width}×${focus.frame.height}]`,
    ...(shape ? [`  ${focus.selection ? "selected" : "selected last"}: ${shape.name || "a shape"} at ${shape.path}`] : []),
  ];
}

/** `slate artifact guide <kind>`: what get_artifact_guide says, and how its tools are called here. */
export function artifactGuide(kind: ArtifactKind): string[] {
  return [
    ARTIFACT_GUIDES[kind],
    "",
    "In a terminal:",
    `- Create it: slate artifact create "title" <file|-> --kind ${kind}`,
    "- Replace its content: slate artifact update <key> <file|->",
    `- Make another artifact ${kind}, with its key and history kept: slate artifact update <key> <file|-> --kind ${kind}`,
    '- update_artifact\'s edits: slate artifact update <key> --edits <file|->, a JSON list of {"old": "...", "new": "..."}; each old must occur once.',
    ...(["sheet", "design", "site"].includes(kind) ? ["- Its ops: slate artifact update <key> --ops <file|->, a JSON list; content_file is a path from where you are."] : []),
    ...(kind === "site" ? ["- A folder already built: slate site push <dir> [--to <key>]"] : []),
    ...(kind === "design" ? ["- No picture comes back here: open the address the command prints to see the frames."] : []),
  ];
}
