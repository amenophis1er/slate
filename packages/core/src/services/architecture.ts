import { type FSWatcher, existsSync, readFileSync, readdirSync, realpathSync, statSync, watch } from "node:fs";
import path from "node:path";
import { SlateError, notFound } from "../errors.js";
import type { EventBus, SlateEvent } from "../events.js";
import { isInside } from "../paths.js";
import { idSchema } from "../schemas.js";
import { type Ctx, parse } from "./context.js";
import { MAX_REF_BYTES } from "./refs.js";
import { projectRow } from "./rows.js";

/** Where `slate arch` writes a project's views, relative to its root. */
export const ARCHITECTURE_DIR = "docs/architecture";
/** At most this many views are listed; the generator writes a handful. */
export const MAX_ARCHITECTURE_VIEWS = 50;
/** At most this many projects are watched at once; the oldest watch is dropped first. */
export const MAX_ARCHITECTURE_WATCHES = 32;
/** facts.json and components.json larger than this are not read for the status. */
const MAX_MODEL_BYTES = 8 * 1024 * 1024;
/** How long after the last change in the directory `architecture.changed` is published. */
export const ARCHITECTURE_DEBOUNCE_MS = 200;

/** One markdown view in the project's `docs/architecture`. */
export interface ArchitectureView {
  /** The file name without `.md`: `system`, `flow-move-item`. */
  name: string;
  /** The first `# ` heading, or the name when there is none. */
  title: string;
  /** Relative to the project root: `docs/architecture/system.md`. */
  file: string;
  mtime: string;
  size: number;
}

/**
 * Whether the agent-written component descriptions (components.json) follow the generated facts.json:
 * - none: no components.json (or no facts.json to compare it with);
 * - current: it was last verified against this facts.json;
 * - behind: facts.json was regenerated since (the code moved on); `/slate:arch` refreshes it.
 */
export type ComponentsState = "none" | "current" | "behind";

export interface ArchitectureStatus {
  components: ComponentsState;
}

export interface ArchitectureContent extends ArchitectureView {
  markdown: string;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** The generator's views first, in the order it writes them, then flows and the rest by name. */
const ORDER = ["system", "packages", "components"];
const rank = (name: string) => {
  const i = ORDER.indexOf(name);
  return i >= 0 ? i : name.startsWith("flow-") ? ORDER.length : ORDER.length + 1;
};

function titleOf(markdown: string, name: string): string {
  const m = /^#[ \t]+(.+?)[ \t#]*$/m.exec(markdown);
  return m ? m[1]!.trim() : name;
}

/** The project's architecture directory with symlinks resolved, or null when there is none inside the project. */
function directoryOf(root: string): string | null {
  const dir = path.join(root, ARCHITECTURE_DIR);
  if (!existsSync(dir)) return null;
  try {
    const real = realpathSync.native(dir);
    if (!isInside(real, realpathSync.native(root)) || !statSync(real).isDirectory()) return null;
    return real;
  } catch {
    return null;
  }
}

/** A view's file, confined to `dir`: a plain `.md` file directly inside it (no traversal, no symlink out). */
function fileOf(dir: string, name: string): { abs: string; size: number; mtime: Date } | null {
  if (!NAME.test(name)) return null;
  const candidate = path.join(dir, `${name}.md`);
  try {
    const real = realpathSync.native(candidate);
    if (path.dirname(real) !== dir) return null;
    const stat = statSync(real);
    if (!stat.isFile()) return null;
    return { abs: real, size: stat.size, mtime: stat.mtime };
  } catch {
    return null;
  }
}

/**
 * Read-only access to the Mermaid views `slate arch` writes to `<project>/docs/architecture/*.md`,
 * and a watch on that directory that publishes `architecture.changed` for the project (debounced).
 * A watch starts when a project's views are listed and lasts until the project is removed or
 * `close` (a new path moves it); at most MAX_ARCHITECTURE_WATCHES at once, the oldest dropped first.
 */
export function createArchitectureService(ctx: Ctx, events: EventBus) {
  const { store } = ctx;

  function locate(projectId: string) {
    const project = projectRow(store, parse(idSchema, projectId));
    return { project, dir: existsSync(project.path) ? directoryOf(project.path) : null };
  }

  function view(name: string, file: { size: number; mtime: Date }, markdown: string): ArchitectureView {
    return { name, title: titleOf(markdown, name), file: `${ARCHITECTURE_DIR}/${name}.md`, mtime: file.mtime.toISOString(), size: file.size };
  }

  /** The views in the project's architecture directory; empty when it has none. Starts the directory's watch. */
  function list(projectId: string): ArchitectureView[] {
    const { project, dir } = locate(projectId);
    watchProject(project.id);
    if (!dir) return [];
    const out: ArchitectureView[] = [];
    const names = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .filter((n) => NAME.test(n));
    for (const name of names) {
      const file = fileOf(dir, name);
      if (!file || file.size > MAX_REF_BYTES) continue;
      out.push(view(name, file, readFileSync(file.abs, "utf8")));
    }
    out.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    return out.slice(0, MAX_ARCHITECTURE_VIEWS);
  }

  /** One view's markdown, by name (`system`, not `system.md` or a path). */
  function read(projectId: string, name: string): ArchitectureContent {
    const { dir } = locate(projectId);
    const file = dir ? fileOf(dir, name) : null;
    if (!dir || !file) throw notFound("architecture view", name);
    if (file.size > MAX_REF_BYTES) {
      throw new SlateError("too_large", `${name}.md is ${file.size} bytes; the limit is ${MAX_REF_BYTES}`, { size: file.size, limit: MAX_REF_BYTES });
    }
    const markdown = readFileSync(file.abs, "utf8");
    return { ...view(name, file, markdown), markdown };
  }

  /**
   * Compares the facts hash components.json was stamped with (`verify --write` stamps it) with facts.json's; a file without
   * a stamp is behind when it is older than facts.json. Reads two files, hashes nothing.
   */
  function status(projectId: string): ArchitectureStatus {
    const { dir } = locate(projectId);
    if (!dir) return { components: "none" };
    const json = (name: string) => {
      const abs = path.join(dir, name);
      try {
        const stat = statSync(abs);
        if (!stat.isFile() || stat.size > MAX_MODEL_BYTES) return null;
        return { mtime: stat.mtimeMs, data: JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown> };
      } catch {
        return null;
      }
    };
    const components = json("components.json");
    const facts = components ? json("facts.json") : null;
    if (!components || !facts) return { components: "none" };
    const hash = (facts.data.sources as { hash?: unknown } | undefined)?.hash;
    const stamp = components.data.facts;
    const behind = typeof stamp === "string" && typeof hash === "string" ? stamp !== hash : components.mtime < facts.mtime;
    return { components: behind ? "behind" : "current" };
  }

  const watches = new Map<string, { root: string; close(): void }>();

  // While anything is watched: a removed project needs no watch, and one whose path changed watches its new path.
  const pathOf = (id: string) => (store.db.prepare("SELECT path FROM projects WHERE id = ?").get(id) as { path: string } | undefined)?.path;
  const onEvent = (e: SlateEvent) => {
    if (!e.type.startsWith("project.") && e.type !== "workspace.deleted") return;
    for (const [id, w] of [...watches]) {
      const now = pathOf(id);
      if (now === w.root) continue;
      unwatch(id);
      if (now) watchProject(id);
    }
  };
  let unsubscribe: (() => void) | null = null;

  function unwatch(projectId: string): void {
    watches.get(projectId)?.close();
    watches.delete(projectId);
    if (watches.size === 0) {
      unsubscribe?.();
      unsubscribe = null;
    }
  }

  /**
   * Watches the project's architecture directory, or while it does not exist the nearest existing
   * of `docs` and the project root (non-recursive, so cheap), moving down once the directory appears.
   */
  function watchProject(projectId: string): void {
    if (watches.has(projectId)) return;
    const project = projectRow(store, projectId);
    if (!existsSync(project.path)) return;
    while (watches.size >= MAX_ARCHITECTURE_WATCHES) unwatch(watches.keys().next().value!);
    const root = project.path;
    const levels = [path.join(root, ARCHITECTURE_DIR), path.join(root, "docs"), root];
    let watcher: FSWatcher | null = null;
    let watching = -1;
    let timer: NodeJS.Timeout | null = null;
    let closed = false;

    const publish = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (closed) return;
        events.publish({ type: "architecture.changed", workspaceId: project.workspace_id, projectId, id: projectId, at: ctx.now() });
      }, ARCHITECTURE_DEBOUNCE_MS);
      timer.unref?.();
    };
    const deepest = () => levels.findIndex((l) => existsSync(l));
    /** Watches the deepest existing level; again when a deeper one appeared while the watch started. */
    const arm = () => {
      for (;;) {
        watcher?.close();
        watcher = null;
        watching = deepest();
        if (watching < 0) return;
        try {
          watcher = watch(levels[watching]!, { persistent: false }, onChange);
          watcher.on("error", () => {
            if (!closed) arm();
          });
        } catch {
          watcher = null;
        }
        if (deepest() === watching) return;
      }
    };
    const onChange = () => {
      if (closed) return;
      // The directory appeared or went away: watch the new level, and say so when the views changed.
      if (deepest() !== watching) {
        const had = watching === 0;
        arm();
        if (had || watching === 0) publish();
        return;
      }
      if (watching === 0) publish();
    };
    arm();
    unsubscribe ??= events.subscribe(onEvent);
    watches.set(projectId, {
      root,
      close() {
        closed = true;
        if (timer) clearTimeout(timer);
        watcher?.close();
      },
    });
  }

  /** Stops every watch (server shutdown). */
  function close(): void {
    for (const id of [...watches.keys()]) unwatch(id);
  }

  return { list, read, status, close, watching: () => [...watches.keys()] };
}

export type ArchitectureService = ReturnType<typeof createArchitectureService>;
