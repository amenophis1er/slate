import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { locateRepo, resolveCommit } from "../git.js";
import { artifactKey, resolveArtifactId } from "../keys.js";
import { expandHome, isInside, normalizePath } from "../paths.js";
import { idSchema, refAddSchema } from "../schemas.js";
import type { RefAddInput, RefType } from "../schemas.js";
import type { ArtifactKind, ProjectCommit, Ref, RefArtifact, RefContent } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { type ProjectRow, itemRow, projectRow, refRow, toRef } from "./rows.js";

export const MAX_REF_BYTES = 256 * 1024;
/** How many repositories commit resolution and discovery read per workspace (the item's project counts). */
export const MAX_WORKSPACE_REPOS = 25;

/** A project whose repository is read for commits. */
export interface CommitSource {
  id: string;
  name: string;
  path: string;
}

function sandboxError(target: string, root: string): SlateError {
  return new SlateError("sandbox", `${target} is outside the project root ${root}`, { target, root });
}

/** Resolves a file ref target inside `root`, rejecting traversal and symlink escapes. */
export function resolveInside(root: string, target: string): string {
  const abs = path.resolve(root, expandHome(target));
  if (!isInside(abs, root)) throw sandboxError(target, root);
  if (!isInside(normalizePath(abs), normalizePath(root))) throw sandboxError(target, root);
  return abs;
}

/** Lines of a file ref, 1-based and inclusive: `#L40` is `{ start: 40, end: 40 }`. */
export interface LineRange {
  start: number;
  end: number;
}

const LINE_SUFFIX = /#L(\d+)(?:-L?(\d+))?$/;
/** Anything that starts like a line suffix; when LINE_SUFFIX does not match it, the suffix is malformed. */
const LINE_LIKE = /#L\d[^#/]*$/;

/**
 * Splits a file ref target into its path and optional line range: `src/a.ts#L40-80`.
 * Accepts `#L40`, `#L40-80` and `#L40-L80`; rejects line 0, an end before the start and a malformed suffix.
 */
export function splitFileTarget(target: string): { path: string; lines: LineRange | null } {
  const m = LINE_SUFFIX.exec(target);
  if (!m) {
    if (LINE_LIKE.test(target)) throw invalid(`not a line range: ${target.slice(target.lastIndexOf("#"))}; use #L40 or #L40-80`);
    return { path: target, lines: null };
  }
  const start = Number(m[1]);
  const end = m[2] === undefined ? start : Number(m[2]);
  if (start < 1) throw invalid(`line numbers start at 1: ${target}`);
  if (end < start) throw invalid(`a line range ends at or after its start: ${target}`);
  return { path: target.slice(0, m.index), lines: { start, end } };
}

/** The canonical suffix of a range: `#L40` for one line, `#L40-80` for several, nothing for none. */
export function lineSuffix(lines: LineRange | null): string {
  if (!lines) return "";
  return lines.end === lines.start ? `#L${lines.start}` : `#L${lines.start}-${lines.end}`;
}

/** Lines with their endings kept, so a slice joins back to the exact text; a final newline ends the last line. */
function splitLines(text: string): string[] {
  return text === "" ? [] : text.split(/(?<=\n)/);
}

function normalizeTarget(type: RefType, target: string, root: string): string {
  switch (type) {
    case "file": {
      const { path: file, lines } = splitFileTarget(target);
      const rel = path.relative(root, resolveInside(root, file));
      if (rel === "") throw invalid("a file ref must point at a file inside the project, not the project root");
      return rel.split(path.sep).join("/") + lineSuffix(lines);
    }
    case "url": {
      let url: URL;
      try {
        url = new URL(target);
      } catch {
        throw invalid(`not a valid URL: ${target}`);
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") throw invalid("url refs must be http or https");
      return url.toString();
    }
    case "commit":
      if (!/^[0-9a-f]{4,64}$/i.test(target)) throw invalid(`not a commit sha: ${target}`);
      return target.toLowerCase();
    case "artifact":
      // Resolved to the artifact's id by the service, which has the store.
      return target;
    case "pr": {
      const n = /^#?(\d+)$/.exec(target);
      if (n) return n[1]!;
      if (/^https?:\/\//.test(target)) return normalizeTarget("url", target, root);
      throw invalid(`a pr ref is a number or a URL: ${target}`);
    }
  }
}

export function looksBinary(buf: Buffer): boolean {
  if (buf.subarray(0, 8192).includes(0)) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return false;
  } catch {
    return true;
  }
}

export function createRefService(ctx: Ctx) {
  const { store } = ctx;
  const db = store.db;

  function owner(itemId: string) {
    const item = itemRow(store, itemId);
    const project = projectRow(store, item.project_id);
    return { item, project };
  }

  /**
   * `restored` is for a ref out of a board file: `createdAt` orders those added in one go (refs list in creation order;
   * it defaults to now), and an artifact need not be on this machine, as after it is deleted.
   */
  function add(input: RefAddInput, restored?: { createdAt: string }): Ref {
    const { itemId: ref, type, label, ...rest } = parse(refAddSchema, input);
    let target = rest.target;
    return store.tx(() => {
      const { item, project } = owner(ref);
      const itemId = item.id;
      if (type === "artifact") {
        const artifactId = restored ? (findArtifact(target, project) ?? target) : artifactTarget(target, project.key);
        // Pointing to it again is pointing to it once.
        const same = db.prepare("SELECT id FROM refs WHERE item_id = ? AND type = 'artifact' AND target = ?").get(itemId, artifactId) as { id: string } | undefined;
        if (same) return withArtifact(toRef(refRow(store, same.id)));
        target = artifactId;
      }
      if (type === "file" && project.no_repository === 1) {
        throw invalid(`${project.name} has no repository, so no file to point at; use a url or an artifact, or set the project's path first`);
      }
      const id = ctx.newId();
      db.prepare("INSERT INTO refs (id, item_id, type, target, label, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        id,
        itemId,
        type,
        normalizeTarget(type, target, project.path),
        label ?? null,
        restored?.createdAt ?? ctx.now(),
      );
      ctx.emit("ref.added", { workspaceId: project.workspace_id, projectId: project.id, id });
      return withArtifact(toRef(refRow(store, id)));
    });
  }

  function remove(refId: string): void {
    parse(idSchema, refId);
    store.tx(() => {
      const ref = refRow(store, refId);
      const { project } = owner(ref.item_id);
      db.prepare("DELETE FROM refs WHERE id = ?").run(refId);
      ctx.emit("ref.removed", { workspaceId: project.workspace_id, projectId: project.id, id: refId });
    });
  }

  /**
   * The artifact id an artifact ref's target names: its id or key (`SLT-A3`), or `A3` for one of the item's own
   * project (`projectKey`).
   */
  function artifactTarget(target: string, projectKey: string | null): string {
    const bare = /^[Aa](\d{1,9})$/.exec(target.trim());
    return resolveArtifactId(store, bare && projectKey ? `${projectKey}-A${bare[1]}` : target.trim());
  }

  /** The artifact id an artifact ref on an item of `project` would point to, or null when there is no such artifact here. */
  function findArtifact(target: string, project: { key: string | null }): string | null {
    try {
      return artifactTarget(target, project.key);
    } catch (err) {
      if (err instanceof SlateError && err.code === "not_found") return null;
      throw err;
    }
  }

  /** An artifact ref with the artifact it points to (null when it is not on this machine, or no longer); any other ref as it is. */
  function withArtifact(ref: Ref): Ref {
    if (ref.type !== "artifact") return ref;
    const row = db
      .prepare("SELECT a.id, a.project_id, a.kind, a.title, a.number, p.key AS project_key FROM artifacts a JOIN projects p ON p.id = a.project_id WHERE a.id = ?")
      .get(ref.target) as { id: string; project_id: string; kind: string; title: string; number: number | null; project_key: string | null } | undefined;
    const artifact: RefArtifact | null = row
      ? { id: row.id, key: artifactKey(row.project_key, row.number), projectId: row.project_id, kind: row.kind as ArtifactKind, title: row.title }
      : null;
    return { ...ref, artifact };
  }

  function forItem(itemId: string): Ref[] {
    return (db.prepare("SELECT * FROM refs WHERE item_id = ? ORDER BY created_at, rowid").all(itemId) as never[]).map((row) => withArtifact(toRef(row)));
  }

  /**
   * The repositories commits are read from for an item of `project`: its own first, then the other
   * projects of the workspace by name, one per repository (projects sharing a repository count once),
   * skipping paths that are not repositories, at most MAX_WORKSPACE_REPOS. A workspace with one
   * project reads only that project, as before. A project without a repository is never a source: its folder could sit
   * in a repository that has nothing to do with it (a home directory kept in git).
   */
  function commitSources(project: ProjectRow): CommitSource[] {
    const own: CommitSource[] = project.no_repository === 1 ? [] : [{ id: project.id, name: project.name, path: project.path }];
    const others = db
      .prepare("SELECT * FROM projects WHERE workspace_id = ? AND id <> ? AND no_repository = 0 ORDER BY name, id")
      .all(project.workspace_id, project.id) as unknown as ProjectRow[];
    if (others.length === 0) return own;
    const seen = new Set<string>();
    const ownRepo = own.length > 0 ? locateRepo(project.path) : null;
    if (ownRepo) seen.add(ownRepo.gitdir);
    const out = [...own];
    for (const p of others) {
      if (out.length >= MAX_WORKSPACE_REPOS) break;
      const repo = locateRepo(p.path);
      if (!repo || seen.has(repo.gitdir)) continue;
      seen.add(repo.gitdir);
      out.push({ id: p.id, name: p.name, path: p.path });
    }
    return out;
  }

  /** The sources for the project that owns `itemId`. */
  function sourcesForItem(itemId: string): CommitSource[] {
    return commitSources(owner(itemId).project);
  }

  /** Resolves `sha` in the first source whose repository has it (the item's own project first). */
  async function findCommit(sources: CommitSource[], sha: string): Promise<ProjectCommit | null> {
    for (const source of sources) {
      const found = await resolveCommit(source.path, sha);
      if (found) return { ...found, projectId: source.id, projectName: source.name, projectPath: source.path };
    }
    return null;
  }

  /** The item's refs with each commit ref resolved across the workspace's repositories (`commit`, null when not found). */
  async function resolveForItem(ref: string): Promise<Ref[]> {
    const itemId = itemRow(store, parse(idSchema, ref)).id;
    return resolve(sourcesForItem(itemId), forItem(itemId));
  }

  /** Adds `commit` to each commit ref in `list`, read from the first of `sources` that has the sha. */
  async function resolve(sources: CommitSource[], list: Ref[]): Promise<Ref[]> {
    return Promise.all(list.map(async (ref) => (ref.type === "commit" ? { ...ref, commit: await findCommit(sources, ref.target) } : ref)));
  }

  /**
   * A file ref's content. A ref with a line range (`#L40-80`) returns only those lines and
   * `lines: { start, end, total }`; `full` returns the whole file and still reports the range.
   */
  function read(refId: string, options: { full?: boolean } = {}): RefContent {
    const ref = toRef(refRow(store, parse(idSchema, refId)));
    if (ref.type !== "file") throw invalid(`ref ${refId} is ${ref.type === "artifact" ? "an" : "a"} ${ref.type} ref; only file refs can be read`);
    const { project } = owner(ref.itemId);
    const target = splitFileTarget(ref.target);
    const abs = resolveInside(project.path, target.path);
    if (!existsSync(abs)) return { ref, path: abs, state: "missing" };
    const stat = statSync(abs);
    if (!stat.isFile()) throw invalid(`${target.path} is not a regular file`);
    if (stat.size > MAX_REF_BYTES) {
      throw new SlateError("too_large", `${target.path} is ${stat.size} bytes; the limit is ${MAX_REF_BYTES}`, {
        size: stat.size,
        limit: MAX_REF_BYTES,
      });
    }
    const buf = readFileSync(abs);
    if (looksBinary(buf)) return { ref, path: abs, state: "binary", size: buf.length };
    const content = buf.toString("utf8");
    if (!target.lines) return { ref, path: abs, state: "ok", size: buf.length, content };
    const all = splitLines(content);
    const lines = { ...target.lines, total: all.length };
    if (options.full) return { ref, path: abs, state: "ok", size: buf.length, content, lines };
    return { ref, path: abs, state: "ok", size: buf.length, content: all.slice(lines.start - 1, lines.end).join(""), lines };
  }

  return { add, remove, findArtifact, read, forItem, resolveForItem, resolve, commitSources, sourcesForItem, findCommit };
}

export type RefService = ReturnType<typeof createRefService>;
