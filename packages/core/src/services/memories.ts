/**
 * Claude Code's memories of a project, read where Claude Code keeps them: `~/.claude/projects/<slug>/memory/` (or under
 * CLAUDE_CONFIG_DIR), one markdown file per fact with a frontmatter (`name`, `description`, `metadata.type`), and the
 * MEMORY.md index. The slug is the project's path with every character other than a letter or digit made `-`. Nothing is
 * copied into the store and nothing is written: the files stay Claude Code's, so the reader is kept thin.
 *
 * Each memory is checked against the code: a backticked path that is not in the repository, or a backticked identifier
 * or flag that none of the sources listed in the project's facts.json contains, is reported as stale. Without a
 * facts.json only paths are checked.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isInside } from "../paths.js";
import { idSchema } from "../schemas.js";
import { archSourceOf } from "./architecture.js";
import { type Ctx, parse } from "./context.js";
import { projectRow } from "./rows.js";

/** A memory file larger than this is listed without its body. */
const MAX_MEMORY_BYTES = 64 * 1024;
/** At most this many memories are read. */
export const MAX_MEMORIES = 200;
/** Source files larger than this are left out of the identifier check. */
const MAX_SOURCE_BYTES = 1024 * 1024;

export interface StaleMention {
  /** The backticked text, as the memory has it. */
  text: string;
  kind: "path" | "identifier" | "flag";
}

export interface Memory {
  /** The file name, `work-autonomously.md`. */
  file: string;
  name: string;
  description: string | null;
  /** `user`, `feedback`, `project`, `reference`, or what the file says. */
  type: string | null;
  /** The markdown after the frontmatter; null when the file is too large. */
  body: string | null;
  mtime: string;
  /** What the memory names that the code no longer has. */
  stale: StaleMention[];
}

export interface ProjectMemories {
  /** The directory Claude Code keeps them in. */
  dir: string;
  exists: boolean;
  /** MEMORY.md, the index Claude Code loads into each session; null when there is none. */
  index: string | null;
  memories: Memory[];
  /** Whether identifiers and flags were checked (the project has a facts.json); paths always are. */
  checked: { paths: true; identifiers: boolean };
}

/** Claude Code's directory for a project at `projectPath`. */
export function claudeMemoryDir(projectPath: string, env: NodeJS.ProcessEnv = process.env): string {
  const config = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  return path.join(config, "projects", projectPath.replace(/[^A-Za-z0-9]/g, "-"), "memory");
}

/** The frontmatter between leading `---` lines: top-level `key: value`, and one level of nesting (`metadata:`). */
export function frontmatter(text: string): { fields: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  let parent: string | null = null;
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^(\s*)([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, indent, key, raw] = kv;
    const value = raw!.trim().replace(/^(["'])(.*)\1$/, "$2");
    if (indent!.length === 0) {
      parent = value === "" ? key! : null;
      if (value !== "") fields[key!] = value;
    } else if (parent) fields[`${parent}.${key}`] = value;
  }
  return { fields, body: text.slice(m[0].length) };
}

/** Backticked spans of a markdown body, outside fenced code blocks. */
function spans(body: string): string[] {
  const out: string[] = [];
  const prose = body.replace(/^```[\s\S]*?^```/gm, "");
  for (const m of prose.matchAll(/`([^`\n]+)`/g)) out.push(m[1]!.trim());
  return out;
}

const PATH = /^(?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@-]+)+\/?$|^[\w@-][\w.@-]*\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|sh|sql|css|yml|yaml|toml)$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*(?:\(\))?$/;
const FLAG = /^--[a-z][\w-]*$/;

/**
 * What a backticked span names, when it is something the code can be checked for: a path (with a `/`, or a file name
 * with a known extension; a `:line` or `#L` suffix is dropped), a flag (`--require`), or an identifier that looks like
 * code (camelCase, snake_case, or ending in `()`). Plain words, commands with spaces and paths outside the repository
 * (`~/`, `/`) are not checked.
 */
export function checkable(span: string): { kind: StaleMention["kind"]; value: string } | null {
  if (/\s/.test(span) || /^[~/@]/.test(span) || span.includes("...") || span.includes("…") || /^[a-z]+:\/\//i.test(span)) return null;
  const bare = span.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/, "");
  if (PATH.test(bare)) return { kind: "path", value: bare.replace(/^\.\//, "").replace(/\/$/, "") };
  if (FLAG.test(span)) return { kind: "flag", value: span.replace(/^-+/, "") };
  if (IDENTIFIER.test(span)) {
    const name = span.replace(/\(\)$/, "");
    const codeLike = span.endsWith("()") || /[a-z][A-Z]/.test(name) || (name.includes("_") && name.length > 3);
    return codeLike ? { kind: "identifier", value: name } : null;
  }
  return null;
}

/** The words of the project's sources (by facts.json), for identifiers and flags; null without a facts.json. */
interface Words {
  stamp: string;
  words: Set<string>;
  files: string[];
}

export function createMemoryService(ctx: Ctx, env: NodeJS.ProcessEnv = process.env) {
  const { store } = ctx;
  const cache = new Map<string, Words>();

  function wordsOf(projectId: string, root: string, factsFile: string): Words | null {
    let stamp: string;
    let facts: { sources?: { hash?: string; files?: Record<string, string> } };
    try {
      const stat = statSync(factsFile);
      stamp = `${stat.mtimeMs}:${stat.size}`;
      const known = cache.get(projectId);
      if (known?.stamp === stamp) return known;
      facts = JSON.parse(readFileSync(factsFile, "utf8"));
    } catch {
      return null;
    }
    const files = Object.keys(facts.sources?.files ?? {});
    const words = new Set<string>();
    for (const file of files) {
      const abs = path.join(root, file);
      try {
        if (!isInside(abs, root) || statSync(abs).size > MAX_SOURCE_BYTES) continue;
        for (const w of readFileSync(abs, "utf8").match(/[A-Za-z_$][\w$-]*/g) ?? []) {
          words.add(w);
          // `slate-hook` also holds `slate` and `hook`, for flags spelled in code as option names.
          if (w.includes("-")) for (const part of w.split("-")) if (part) words.add(part);
        }
      } catch {
        // a file listed in facts.json but gone: the stale check of the facts says so, not this one
      }
    }
    const out = { stamp, words, files };
    cache.set(projectId, out);
    return out;
  }

  /**
   * Whether a path a memory names is in the project: relative to its root, or a file name some source has. Null when it
   * cannot be told: a path whose first directory the repository does not have is taken to be somewhere else (another
   * repository, an `owner/repo` slug, a branch such as `feature/x`) and is not checked.
   */
  function pathExists(root: string, value: string, sources: string[] | null): boolean | null {
    if (value.includes("/") && !existsSync(path.join(root, value.split("/")[0]!))) return null;
    const abs = path.resolve(root, value);
    if (isInside(abs, root) && existsSync(abs)) return true;
    if (!value.includes("/")) return sources?.some((f) => f === value || f.endsWith(`/${value}`)) ?? true;
    // A path relative to a package (`src/api.ts`) rather than the root.
    return sources?.some((f) => f.endsWith(`/${value}`)) ?? false;
  }

  /** The project's memories, newest first, each with what it names that the code no longer has. */
  function list(projectId: string): ProjectMemories {
    const project = projectRow(store, parse(idSchema, projectId));
    const dir = claudeMemoryDir(project.path, env);
    const arch = archSourceOf(store, project).dir;
    const words = arch ? wordsOf(project.id, project.path, path.join(arch, "facts.json")) : null;
    const result: ProjectMemories = { dir, exists: existsSync(dir), index: null, memories: [], checked: { paths: true, identifiers: words !== null } };
    if (!result.exists) return result;
    try {
      result.index = readFileSync(path.join(dir, "MEMORY.md"), "utf8");
    } catch {
      result.index = null;
    }
    const names = readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md");
    for (const file of names.slice(0, MAX_MEMORIES)) {
      const abs = path.join(dir, file);
      let stat;
      try {
        stat = statSync(abs);
        if (!stat.isFile()) continue;
      } catch {
        continue;
      }
      const text = stat.size > MAX_MEMORY_BYTES ? null : readFileSync(abs, "utf8");
      const { fields, body }: { fields: Record<string, string>; body: string | null } = text === null ? { fields: {}, body: null } : frontmatter(text);
      const stale: StaleMention[] = [];
      const seen = new Set<string>();
      for (const span of body ? spans(body) : []) {
        const c = checkable(span);
        if (!c || seen.has(span)) continue;
        seen.add(span);
        const ok = c.kind === "path" ? pathExists(project.path, c.value, words?.files ?? null) : words ? words.words.has(c.value) : null;
        if (ok === false) stale.push({ text: span, kind: c.kind });
      }
      result.memories.push({
        file,
        name: fields.name ?? file.replace(/\.md$/, ""),
        description: fields.description ?? null,
        type: fields["metadata.type"] ?? fields.type ?? null,
        body,
        mtime: stat.mtime.toISOString(),
        stale,
      });
    }
    result.memories.sort((a, b) => (a.mtime < b.mtime ? 1 : a.mtime > b.mtime ? -1 : 0));
    return result;
  }

  return { list };
}

export type MemoryService = ReturnType<typeof createMemoryService>;
