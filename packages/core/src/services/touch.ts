import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { changedFiles, workTreeOf } from "../git.js";
import { idSchema, milestoneSchema } from "../schemas.js";
import type { ProjectCommit } from "../types.js";
import { ARCHITECTURE_DIR, archSourceOf } from "./architecture.js";
import { type Ctx, parse } from "./context.js";
import type { ItemService } from "./items.js";
import { type ProjectRow, itemRow, projectRow } from "./rows.js";

/** Files at most this large are read as the model; facts.json for a big repository stays well under it. */
const MAX_MODEL_BYTES = 8 * 1024 * 1024;
/** An item's touched component names at most this many of its files. */
export const MAX_TOUCH_PATHS = 20;

/** Which part of the architecture model a touched entry comes from. */
export type TouchKind = "component" | "package" | "other";

/** What the model knows: `components` when docs/architecture/components.json has any, else `packages` from facts.json. */
export type TouchModel = "components" | "packages";

export interface TouchedComponent {
  /** The component id (`items-service`), the fact node id of a package (`package:@slate/core`), or `other`. */
  id: string;
  label: string;
  kind: TouchKind;
  /** Distinct files changed in it. */
  files: number;
  /** Commits that changed at least one of its files. */
  commits: number;
}

export interface ItemTouchedComponent extends TouchedComponent {
  /** The files, relative to the project root, at most MAX_TOUCH_PATHS. */
  paths: string[];
}

export interface MilestoneTouchedComponent extends TouchedComponent {
  /** Distinct items whose commits changed it. */
  items: number;
}

export interface ItemTouch {
  itemId: string;
  /** Null when the project has no architecture model: then `components` is empty. */
  model: TouchModel | null;
  /** The item's commits read from its own project's repository. */
  commits: number;
  /** Most files first; `other` (files no component or package claims) last. */
  components: ItemTouchedComponent[];
  /** A commit changed more files than the cap, so the counts are a floor. */
  truncated: boolean;
}

export interface MilestoneTouch {
  projectId: string;
  /** The milestone asked for; null for items without one. Unset with `all`. */
  milestone: string | null;
  /** Every item of the project, whatever its milestone. */
  all: boolean;
  model: TouchModel | null;
  /** Items in scope with at least one commit. */
  items: number;
  commits: number;
  /** Most items first, then most files; `other` last. */
  components: MilestoneTouchedComponent[];
  truncated: boolean;
}

interface Entry {
  id: string;
  label: string;
  kind: TouchKind;
}

interface Model {
  kind: TouchModel;
  /** Components with their file globs, in the file's order. */
  components: { entry: Entry; globs: RegExp[] }[];
  /** Packages by directory, longest first. */
  packages: { entry: Entry; dir: string }[];
}

const OTHER: Entry = { id: "other", label: "Other", kind: "other" };

/** The glob dialect of `slate arch` (packages/arch/src/sources.ts): `**` spans directories, `*` and `?` stay within one. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readJson(file: string): unknown {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MAX_MODEL_BYTES) return null;
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The components of components.json that have an id, a label and globs; malformed ones are skipped, not fatal. */
function componentsOf(doc: unknown): Model["components"] {
  if (!isObject(doc) || !Array.isArray(doc.components)) return [];
  const out: Model["components"] = [];
  const seen = new Set<string>();
  for (const c of doc.components as unknown[]) {
    if (!isObject(c) || typeof c.id !== "string" || !c.id || c.id === OTHER.id || seen.has(c.id) || !Array.isArray(c.files)) continue;
    const globs = (c.files as unknown[]).filter((g): g is string => typeof g === "string" && g.length > 0).map(globToRegExp);
    if (globs.length === 0) continue;
    seen.add(c.id);
    out.push({ entry: { id: c.id, label: typeof c.label === "string" && c.label ? c.label : c.id, kind: "component" }, globs });
  }
  return out;
}

/** The package nodes of facts.json with their directory (`attrs.dir`, else the directory of their package.json). */
function packagesOf(doc: unknown): Model["packages"] {
  if (!isObject(doc) || !Array.isArray(doc.nodes)) return [];
  const out: Model["packages"] = [];
  for (const n of doc.nodes as unknown[]) {
    if (!isObject(n) || n.kind !== "package" || typeof n.id !== "string") continue;
    const attrs = isObject(n.attrs) ? n.attrs : {};
    const dir = typeof attrs.dir === "string" ? attrs.dir : typeof n.file === "string" ? path.posix.dirname(n.file) : null;
    if (dir === null) continue;
    const clean = dir === "." ? "" : dir.replace(/^\.\//, "").replace(/\/+$/, "");
    out.push({ entry: { id: n.id, label: typeof n.label === "string" && n.label ? n.label : n.id, kind: "package" }, dir: clean });
  }
  return out.sort((a, b) => b.dir.length - a.dir.length);
}

/** Where a project-relative file belongs: the first component whose glob matches, else the deepest package containing it, else Other. */
function classify(model: Model, file: string): Entry {
  for (const c of model.components) if (c.globs.some((g) => g.test(file))) return c.entry;
  for (const p of model.packages) if (p.dir === "" || file === p.dir || file.startsWith(`${p.dir}/`)) return p.entry;
  return OTHER;
}

class Tally {
  private readonly rows = new Map<string, { entry: Entry; files: Set<string>; commits: Set<string>; items: Set<string> }>();
  add(entry: Entry, file: string, sha: string, itemIds: readonly string[]) {
    const key = `${entry.kind}:${entry.id}`;
    let row = this.rows.get(key);
    if (!row) this.rows.set(key, (row = { entry, files: new Set(), commits: new Set(), items: new Set() }));
    row.files.add(file);
    row.commits.add(sha);
    for (const id of itemIds) row.items.add(id);
  }
  list() {
    return [...this.rows.values()].map((r) => ({ ...r.entry, files: r.files.size, commits: r.commits.size, items: r.items.size, paths: [...r.files].sort() }));
  }
}

const otherLast = (a: { kind: TouchKind }, b: { kind: TouchKind }) => Number(a.kind === "other") - Number(b.kind === "other");

/**
 * The component touch map: which parts of a project's architecture model an item's commits, or a
 * milestone's, changed. The model is `docs/architecture/components.json` (agent-written components
 * with file globs) when it has components, falling back per file to the packages of `facts.json`
 * (longest directory prefix); what neither claims is Other. Only commits read from the project's own
 * repository count: a sibling repository's files are not in this project's model.
 */
export function createTouchService(ctx: Ctx, items: ItemService) {
  const { store } = ctx;
  const models = new Map<string, { stamp: string; model: Model | null }>();

  function stampOf(file: string): string {
    try {
      const s = statSync(file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "-";
    }
  }

  /** The project's model, re-read when components.json or facts.json changed; null when neither gives anything. */
  function modelOf(project: ProjectRow): Model | null {
    const dir = archSourceOf(store, project).dir ?? path.join(project.path, ARCHITECTURE_DIR);
    const componentsFile = path.join(dir, "components.json");
    const factsFile = path.join(dir, "facts.json");
    const stamp = `${stampOf(componentsFile)}|${stampOf(factsFile)}`;
    const known = models.get(project.id);
    if (known && known.stamp === stamp) return known.model;
    const components = componentsOf(readJson(componentsFile));
    const packages = packagesOf(readJson(factsFile));
    const model: Model | null = components.length || packages.length ? { kind: components.length ? "components" : "packages", components, packages } : null;
    models.set(project.id, { stamp, model });
    return model;
  }

  /**
   * The commits read from the project's own repository, and each one's changed files relative to the
   * project root; a file of the repository outside the project root is `../`-relative with `inside: false`.
   */
  async function filesOf<C extends ProjectCommit>(project: ProjectRow, commits: readonly C[]) {
    const own = commits.filter((c) => c.projectId === project.id);
    const diffs = await changedFiles(project.path, own.map((c) => c.sha));
    const root = workTreeOf(project.path);
    const prefix = root ? path.relative(root, project.path).split(path.sep).join("/") : "";
    const out = new Map<string, { files: { file: string; inside: boolean }[]; truncated: boolean }>();
    for (const [sha, diff] of diffs) {
      const files = diff.files.map((f) => {
        if (!prefix) return { file: f, inside: true };
        return f.startsWith(`${prefix}/`) ? { file: f.slice(prefix.length + 1), inside: true } : { file: path.posix.relative(prefix, f), inside: false };
      });
      out.set(sha, { files, truncated: diff.truncated });
    }
    return { own, out };
  }

  /** The components an item's commits touched, with file and commit counts. */
  async function forItem(id: string): Promise<ItemTouch> {
    const row = itemRow(store, parse(idSchema, id));
    const project = projectRow(store, row.project_id);
    const model = modelOf(project);
    const commits = await items.commits(row.id);
    const { own, out } = await filesOf(project, commits);
    const tally = new Tally();
    let truncated = false;
    if (model) {
      for (const c of own) {
        const diff = out.get(c.sha);
        if (!diff) continue;
        truncated ||= diff.truncated;
        for (const f of diff.files) tally.add(f.inside ? classify(model, f.file) : OTHER, f.file, c.sha, [row.id]);
      }
    }
    const components = tally
      .list()
      .map(({ items: _, paths, ...c }) => ({ ...c, paths: paths.slice(0, MAX_TOUCH_PATHS) }))
      .sort((a, b) => otherLast(a, b) || b.files - a.files || b.commits - a.commits || a.label.localeCompare(b.label));
    return { itemId: row.id, model: model?.kind ?? null, commits: own.length, components, truncated };
  }

  /**
   * The components touched by the commits of a milestone's items: `milestone` names one, null means
   * items without a milestone, undefined means every item of the project. Counts items and distinct
   * files per component.
   */
  async function forMilestone(projectId: string, milestone?: string | null): Promise<MilestoneTouch> {
    const project = projectRow(store, parse(idSchema, projectId));
    const wanted = milestone === undefined || milestone === null ? milestone : parse(milestoneSchema, milestone);
    const all = wanted === undefined;
    const model = modelOf(project);
    const scope = new Set(
      (store.db.prepare("SELECT id, milestone FROM items WHERE project_id = ?").all(project.id) as { id: string; milestone: string | null }[])
        .filter((r) => all || r.milestone === wanted)
        .map((r) => r.id),
    );
    const related = (await items.relatedCommits(project))
      .map((c) => ({ ...c, itemIds: c.itemIds.filter((id) => scope.has(id)) }))
      .filter((c) => c.itemIds.length > 0);
    const { own, out } = await filesOf(project, related);
    const tally = new Tally();
    const touchedItems = new Set<string>();
    let truncated = false;
    for (const c of own) for (const id of c.itemIds) touchedItems.add(id);
    if (model) {
      for (const c of own) {
        const diff = out.get(c.sha);
        if (!diff) continue;
        truncated ||= diff.truncated;
        for (const f of diff.files) tally.add(f.inside ? classify(model, f.file) : OTHER, f.file, c.sha, c.itemIds);
      }
    }
    const components = tally
      .list()
      .map(({ paths: _, ...c }) => c)
      .sort((a, b) => otherLast(a, b) || b.items - a.items || b.files - a.files || a.label.localeCompare(b.label));
    return { projectId: project.id, milestone: all ? null : wanted, all, model: model?.kind ?? null, items: touchedItems.size, commits: own.length, components, truncated };
  }

  return { forItem, forMilestone };
}

export type TouchService = ReturnType<typeof createTouchService>;
