import { type FSWatcher, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import path from "node:path";
import { SlateError, notFound } from "../errors.js";
import type { EventBus, SlateEvent } from "../events.js";
import { isInside } from "../paths.js";
import { idSchema } from "../schemas.js";
import { type Ctx, parse } from "./context.js";
import { MAX_REF_BYTES } from "./refs.js";
import type { ArchRun, ArchRunState } from "../types.js";
import type { Store } from "../store.js";
import { type ProjectRow, projectRow } from "./rows.js";

/** Where `slate arch` writes a project's views, relative to its root. */
export const ARCHITECTURE_DIR = "docs/architecture";
/** Under slate's home: one directory per project whose views slate keeps for itself, outside its repository. */
export const ARCHITECTURE_CACHE = "arch";
/** In a project's cache directory: the last run, as the settings and the tab show it. */
const RUN_FILE = "run.json";
/** At most this many views are listed; the generator writes a handful. */
export const MAX_ARCHITECTURE_VIEWS = 50;
/** At most this many projects are watched at once; the oldest watch is dropped first. */
export const MAX_ARCHITECTURE_WATCHES = 32;
/** facts.json and components.json larger than this are not read for the status. */
const MAX_MODEL_BYTES = 8 * 1024 * 1024;
/** How long after the last change in the directory `architecture.changed` is published. */
export const ARCHITECTURE_DEBOUNCE_MS = 200;
/** When the watches look for themselves after one started or closed: soon, and once more for a busy machine. */
const RECHECK_MS = [100, 500, 2000];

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

/**
 * Where a project's views are read from:
 * - repo: `<project>/docs/architecture`, there already or written by slate (`archAuto`); committed with the code;
 * - cache: slate's own copy, `~/.slate/arch/<project id>`, for a project that keeps none in its repository;
 * - none: neither yet.
 */
export type ArchitectureSource = "repo" | "cache" | "none";

export interface ArchitectureStatus {
  components: ComponentsState;
  source: ArchitectureSource;
  /** The generator can read the project: it has a package.json, tsconfig.json or jsconfig.json (TypeScript or JavaScript). */
  supported: boolean;
  /** A generation for the project is queued or running. */
  running: boolean;
  /** The last run for the cached copy (for the repository's, the project's archRun); null before the first. */
  run: ArchRun | null;
}

/** Whether the architecture generator can read the project at `root`. */
export function archSupported(root: string): boolean {
  return ["package.json", "tsconfig.json", "jsconfig.json"].some((f) => existsSync(path.join(root, f)));
}

/** The directory of slate's own copy of a project's views (it may not exist); null for an in-memory store. */
export function archCacheDir(store: Store, projectId: string): string | null {
  return store.path ? path.join(path.dirname(store.path), ARCHITECTURE_CACHE, projectId) : null;
}

/**
 * The directory a project's views are read from, and from where: the repository's when it has one (or slate writes
 * there, archAuto), else slate's cached copy when there is one.
 */
export function archSourceOf(store: Store, project: ProjectRow): { source: ArchitectureSource; dir: string | null } {
  if (project.no_repository === 1) return { source: "none", dir: null };
  const repo = existsSync(project.path) ? directoryOf(project.path) : null;
  if (repo || project.arch_auto === 1) return { source: "repo", dir: repo };
  const cache = archCacheDir(store, project.id);
  if (cache && existsSync(cache)) return { source: "cache", dir: cache };
  return { source: "none", dir: null };
}

/** Whether there is a repository here the generator can read. */
const readable = (project: ProjectRow) => project.no_repository !== 1 && existsSync(project.path) && archSupported(project.path);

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

/** What is at `file`, or null when that cannot be told. */
function statOf(file: string) {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}

/** The names in `dir`, sorted; none when it cannot be read (it may go away meanwhile). */
function entries(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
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
    return { project, ...archSourceOf(store, project) };
  }

  /** What generates on request: the server's queue registers itself (`onRequest`); without one, nothing does. */
  let requester: ((projectId: string) => void) | null = null;
  const running = new Set<string>();
  const changed = (project: ProjectRow) =>
    events.publish({ type: "architecture.changed", workspaceId: project.workspace_id, projectId: project.id, id: project.id, at: ctx.now() });

  /**
   * Asks for the project's views to be generated now: into its repository when they live there, else into slate's cache.
   * False when nothing can generate (no generator registered, or the project is not TypeScript or JavaScript).
   */
  function request(projectId: string): boolean {
    const project = projectRow(store, parse(idSchema, projectId));
    if (!requester || !readable(project)) return false;
    if (!running.has(project.id)) {
      running.add(project.id);
      changed(project);
    }
    requester(project.id);
    return true;
  }

  /** The queue says a project's run ended (or never started): the tab stops saying it runs. */
  function finished(projectId: string): void {
    if (!running.delete(projectId)) return;
    const project = store.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as ProjectRow | undefined;
    if (project) changed(project);
  }

  /** The cached copy's last run, from its run.json. */
  function cacheRun(projectId: string): ArchRun | null {
    const dir = archCacheDir(store, projectId);
    if (!dir) return null;
    try {
      const run = JSON.parse(readFileSync(path.join(dir, RUN_FILE), "utf8")) as ArchRun;
      return typeof run.head === "string" && typeof run.state === "string" ? run : null;
    } catch {
      return null;
    }
  }

  /** Records a cached run and tells the tab its views changed. */
  function recordCache(projectId: string, run: { head: string; state: ArchRunState; reason: string | null }): void {
    const dir = archCacheDir(store, projectId);
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, RUN_FILE), `${JSON.stringify({ ...run, at: ctx.now() }, null, 2)}\n`);
    const project = store.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as ProjectRow | undefined;
    if (project) changed(project);
  }

  /**
   * Projects whose cached copy follows HEAD: those with a cache directory that keep no views in their repository (not
   * archived). Cache directories of projects that no longer exist are removed.
   */
  function cached(): string[] {
    const root = store.path ? path.join(path.dirname(store.path), ARCHITECTURE_CACHE) : null;
    if (!root || !existsSync(root)) return [];
    const out: string[] = [];
    for (const id of readdirSync(root)) {
      const project = store.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
      if (!project) {
        rmSync(path.join(root, id), { recursive: true, force: true });
        continue;
      }
      if (project.archived === 0 && archSourceOf(store, project).source === "cache") out.push(id);
    }
    return out;
  }

  function view(name: string, file: { size: number; mtime: Date }, markdown: string): ArchitectureView {
    return { name, title: titleOf(markdown, name), file: `${ARCHITECTURE_DIR}/${name}.md`, mtime: file.mtime.toISOString(), size: file.size };
  }

  /**
   * The views of the project; empty when it has none. Starts the watch of its repository's directory. A project with no
   * views anywhere has its cached copy generated (the first open of the tab), when it can be.
   */
  function list(projectId: string): ArchitectureView[] {
    const { project, dir, source } = locate(projectId);
    watchProject(project.id);
    if (source === "none" && !running.has(project.id) && cacheRun(project.id) === null) request(project.id);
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
    const { project, dir, source } = locate(projectId);
    const base = {
      source,
      supported: readable(project),
      running: running.has(project.id),
      run: source === "repo" ? null : cacheRun(project.id),
    };
    return { components: dir ? components(dir) : "none", ...base };
  }

  function components(dir: string): ComponentsState {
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
    if (!components || !facts) return "none";
    const hash = (facts.data.sources as { hash?: unknown } | undefined)?.hash;
    const stamp = components.data.facts;
    const behind = typeof stamp === "string" && typeof hash === "string" ? stamp !== hash : components.mtime < facts.mtime;
    return behind ? "behind" : "current";
  }

  const watches = new Map<string, { root: string; check(): void; close(): void }>();

  /**
   * On macOS a watch reports nothing for a moment after it starts, and starting or closing one restarts the others: what
   * is written then is never reported. So every watch looks for itself a few times after that.
   */
  let rechecks: NodeJS.Timeout[] = [];
  function recheck(): void {
    for (const timer of rechecks) clearTimeout(timer);
    rechecks = RECHECK_MS.map((ms) =>
      setTimeout(() => {
        for (const w of [...watches.values()]) w.check();
      }, ms).unref(),
    );
  }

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
    if (watches.size > 0) recheck();
    else {
      for (const timer of rechecks) clearTimeout(timer);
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
    if (project.no_repository === 1 || !existsSync(project.path)) return;
    while (watches.size >= MAX_ARCHITECTURE_WATCHES) unwatch(watches.keys().next().value!);
    const root = project.path;
    const levels = [path.join(root, ARCHITECTURE_DIR), path.join(root, "docs"), root];
    let watcher: FSWatcher | null = null;
    let watched = { level: -1, id: "" };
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
    /** The deepest existing level and which directory it is: one made again under the same name needs a new watch. */
    const deepest = () => {
      for (const [level, dir] of levels.entries()) {
        const stat = statOf(dir);
        if (stat) return { level, id: `${stat.dev}:${stat.ino}:${stat.birthtimeMs}` };
      }
      return { level: -1, id: "" };
    };
    const isWatched = (place: { level: number; id: string }) => place.level === watched.level && place.id === watched.id;
    /** Watches the deepest existing level; again when a deeper one appeared while the watch started. */
    const arm = () => {
      for (;;) {
        watcher?.close();
        watcher = null;
        watched = deepest();
        if (watched.level < 0) return;
        try {
          watcher = watch(levels[watched.level]!, { persistent: false }, check);
          watcher.on("error", () => {
            if (closed) return;
            arm();
            check();
          });
        } catch {
          watcher = null;
        }
        recheck();
        if (isWatched(deepest())) return;
      }
    };
    /** What the views are, short of reading them: the directory, and its files with their sizes and times. */
    const look = () => {
      const place = deepest();
      if (place.level !== 0) return `${place.level} ${place.id}`;
      const files = entries(levels[0]!).map((name) => {
        const stat = statOf(path.join(levels[0]!, name));
        return stat ? `${name}:${stat.ino}:${stat.size}:${stat.mtimeMs}` : name;
      });
      return [place.id, ...files].join("\n");
    };
    let seen = look();
    /** On an event, or a look without one: nothing is said twice, whichever comes first. */
    const check = () => {
      if (closed) return;
      const now = look();
      if (now === seen) return;
      seen = now;
      const had = watched.level === 0;
      if (!isWatched(deepest())) arm();
      if (had || watched.level === 0) publish();
    };
    arm();
    unsubscribe ??= events.subscribe(onEvent);
    watches.set(projectId, {
      root,
      check,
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

  return {
    list,
    read,
    status,
    close,
    watching: () => [...watches.keys()],
    request,
    finished,
    cached,
    cacheRun,
    recordCache,
    cacheDir: (projectId: string) => archCacheDir(store, projectId),
    /** The server's queue: `request` hands it the project to generate. */
    onRequest(fn: ((projectId: string) => void) | null) {
      requester = fn;
    },
  };
}

export type ArchitectureService = ReturnType<typeof createArchitectureService>;
