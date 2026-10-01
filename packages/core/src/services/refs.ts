import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { SlateError, invalid } from "../errors.js";
import { resolveCommit } from "../git.js";
import { expandHome, isInside, normalizePath } from "../paths.js";
import { idSchema, refAddSchema } from "../schemas.js";
import type { RefAddInput, RefType } from "../schemas.js";
import type { Ref, RefContent } from "../types.js";
import { type Ctx, parse } from "./context.js";
import { itemRow, projectRow, refRow, toRef } from "./rows.js";

export const MAX_REF_BYTES = 256 * 1024;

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

function normalizeTarget(type: RefType, target: string, root: string): string {
  switch (type) {
    case "file": {
      const rel = path.relative(root, resolveInside(root, target));
      if (rel === "") throw invalid("a file ref must point at a file inside the project, not the project root");
      return rel.split(path.sep).join("/");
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
    case "pr": {
      const n = /^#?(\d+)$/.exec(target);
      if (n) return n[1]!;
      if (/^https?:\/\//.test(target)) return normalizeTarget("url", target, root);
      throw invalid(`a pr ref is a number or a URL: ${target}`);
    }
  }
}

function looksBinary(buf: Buffer): boolean {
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

  /** `createdAt` orders refs added in one go (refs list in creation order); it defaults to now. */
  function add(input: RefAddInput, createdAt?: string): Ref {
    const { itemId, type, target, label } = parse(refAddSchema, input);
    return store.tx(() => {
      const { project } = owner(itemId);
      const id = ctx.newId();
      db.prepare("INSERT INTO refs (id, item_id, type, target, label, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        id,
        itemId,
        type,
        normalizeTarget(type, target, project.path),
        label ?? null,
        createdAt ?? ctx.now(),
      );
      ctx.emit("ref.added", { workspaceId: project.workspace_id, projectId: project.id, id });
      return toRef(refRow(store, id));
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

  function forItem(itemId: string): Ref[] {
    return (db.prepare("SELECT * FROM refs WHERE item_id = ? ORDER BY created_at, id").all(itemId) as never[]).map(toRef);
  }

  /** The item's refs with each commit ref resolved against the project's repository (`commit`, null when not found). */
  async function resolveForItem(itemId: string): Promise<Ref[]> {
    const { project } = owner(parse(idSchema, itemId));
    return resolve(project.path, forItem(itemId));
  }

  /** Adds `commit` to each commit ref in `list`, read from the repository at `repoPath`. */
  async function resolve(repoPath: string, list: Ref[]): Promise<Ref[]> {
    return Promise.all(list.map(async (ref) => (ref.type === "commit" ? { ...ref, commit: await resolveCommit(repoPath, ref.target) } : ref)));
  }

  function read(refId: string): RefContent {
    const ref = toRef(refRow(store, parse(idSchema, refId)));
    if (ref.type !== "file") throw invalid(`ref ${refId} is a ${ref.type} ref; only file refs can be read`);
    const { project } = owner(ref.itemId);
    const abs = resolveInside(project.path, ref.target);
    if (!existsSync(abs)) return { ref, path: abs, state: "missing" };
    const stat = statSync(abs);
    if (!stat.isFile()) throw invalid(`${ref.target} is not a regular file`);
    if (stat.size > MAX_REF_BYTES) {
      throw new SlateError("too_large", `${ref.target} is ${stat.size} bytes; the limit is ${MAX_REF_BYTES}`, {
        size: stat.size,
        limit: MAX_REF_BYTES,
      });
    }
    const buf = readFileSync(abs);
    if (looksBinary(buf)) return { ref, path: abs, state: "binary", size: buf.length };
    return { ref, path: abs, state: "ok", size: buf.length, content: buf.toString("utf8") };
  }

  return { add, remove, read, forItem, resolveForItem, resolve };
}

export type RefService = ReturnType<typeof createRefService>;
