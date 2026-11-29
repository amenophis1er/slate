/**
 * Where a repository's arch config comes from: `.slate/arch.json` when it exists, laid over the config `deriveConfig` works
 * out from the repository's layout. A key the file sets replaces the derived value (`entries`, each view and `commands`
 * merge key by key), and one it leaves out keeps it; when the file sets `packages`, the rest is derived from those packages.
 * So a file can be as small as `{ "outDir": "docs/arch" }`. The file itself is a source of facts.json, so editing it makes
 * `check` report the docs stale.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type ArchConfig, CONFIG_FILE, DEFAULT_COMMANDS, type SurfaceRule, manifestGlob } from "./config.js";
import { listFiles } from "./sources.js";

/** Source extensions the extractor parses, in the order their globs are listed. */
const EXTENSIONS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];

/** Left out of a derived config: dependencies, build output, declaration files and tests. */
export const DEFAULT_IGNORE = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/coverage/**",
  "**/*.d.ts",
  "**/*.test.*",
  "**/*.spec.*",
  "**/__tests__/**",
  "**/test/**",
  "**/tests/**",
  "**/fixtures/**",
];

/** Outside resources recognised by the module a file imports; a rule nothing imports draws nothing. */
export const DEFAULT_SURFACES: SurfaceRule[] = [
  {
    id: "mcp-client",
    label: "MCP client",
    direction: "in",
    imports: ["@modelcontextprotocol/sdk/server/stdio.js", "@modelcontextprotocol/sdk/server/streamableHttp.js", "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"],
  },
  { id: "sqlite", label: "SQLite database", direction: "out", imports: ["node:sqlite", "better-sqlite3", "sqlite3", "bun:sqlite"] },
  { id: "postgres", label: "PostgreSQL database", direction: "out", imports: ["pg", "postgres", "@neondatabase/serverless"] },
  { id: "mysql", label: "MySQL database", direction: "out", imports: ["mysql2", "mysql2/promise", "mysql"] },
  { id: "redis", label: "Redis", direction: "out", imports: ["redis", "ioredis"] },
  { id: "git", label: "Git repositories", direction: "out", imports: ["isomorphic-git", "simple-git"] },
];

export interface Workspaces {
  /** Globs of package directories; `["."]` for a repository that is one package. */
  globs: string[];
  /** Negated workspace globs (`!packages/private`), as ignore globs. */
  ignore: string[];
  from: "pnpm-workspace.yaml" | "package.json" | "single package" | typeof CONFIG_FILE;
}

const unquote = (s: string) => s.replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");
/** `./apps/` → `apps`, `./packages/*` → `packages/*`; the root (`""`, `.`, `./`, `./.`) → `.`. */
export const trimGlob = (g: string) => g.replace(/^(\.\/)+/, "").replace(/\/+$/, "").replace(/^\.$/, "") || ".";

/** The `packages:` list of a pnpm-workspace.yaml (block or flow style, on one line or several); enough YAML for that key. */
export function pnpmWorkspaceGlobs(yaml: string): string[] | undefined {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex((l) => /^packages\s*:/.test(l));
  if (start < 0) return undefined;
  const rest = lines[start]!.replace(/^packages\s*:/, "").replace(/\s+#.*$/, "").trim();
  if (rest.startsWith("[")) {
    let flow = rest;
    for (let i = start + 1; !flow.includes("]") && i < lines.length; i++) flow += ` ${lines[i]!.replace(/\s+#.*$/, "")}`;
    return flow.slice(1, flow.indexOf("]")).split(",").map(unquote).filter(Boolean);
  }
  const globs: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    // items may be indented or not (`packages:\n- a` is valid YAML); the list ends at the next key
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (!item) break;
    globs.push(unquote(item[1]!));
  }
  return globs;
}

function readJson<T>(root: string, file: string): T {
  try {
    return JSON.parse(readFileSync(join(root, file), "utf8")) as T;
  } catch (err) {
    throw new Error(`${file}: not JSON (${(err as Error).message})`);
  }
}

export function splitGlobs(globs: string[], from: Workspaces["from"]): Workspaces {
  return {
    globs: [...new Set(globs.filter((g) => !g.startsWith("!")).map(trimGlob))],
    ignore: globs.filter((g) => g.startsWith("!")).map((g) => `${trimGlob(g.slice(1))}/**`),
    from,
  };
}

export function detectWorkspaces(root: string): Workspaces {
  if (existsSync(join(root, "pnpm-workspace.yaml"))) {
    const globs = pnpmWorkspaceGlobs(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"));
    if (globs?.length) return splitGlobs(globs, "pnpm-workspace.yaml");
  }
  if (existsSync(join(root, "package.json"))) {
    const ws = readJson<{ workspaces?: string[] | { packages?: string[] } }>(root, "package.json").workspaces;
    const globs = Array.isArray(ws) ? ws : ws?.packages;
    if (globs?.length) return splitGlobs(globs, "package.json");
  }
  return { globs: ["."], ignore: [], from: "single package" };
}

const under = (pkg: string, rest: string) => (pkg === "." ? rest : `${pkg}/${rest}`);
const any = (root: string, globs: string[], ignore: string[]) => listFiles(root, globs, ignore).length > 0;
const hasSources = (root: string, dir: string, ignore: string[]) => any(root, EXTENSIONS.map((ext) => under(dir, `src/**/*.${ext}`)), ignore);

/**
 * The module globs for one workspace glob: `<glob>/src/**` when each of its packages has a src/, `<glob>/**` when none
 * has, and per package directory when they differ; for the extensions present only.
 */
function moduleGlobs(root: string, glob: string, ignore: string[]): string[] {
  const dirs = listFiles(root, [manifestGlob(glob)], ignore).map((m) => dirname(m));
  const withSrc = dirs.filter((d) => hasSources(root, d, ignore));
  const bases =
    withSrc.length === dirs.length && dirs.length > 0
      ? [under(glob, "src/**")]
      : withSrc.length === 0
        ? [under(glob, "**")]
        : dirs.map((d) => (withSrc.includes(d) ? under(d, "src/**") : under(d, "**")));
  const out: string[] = [];
  for (const base of bases) for (const ext of EXTENSIONS) if (any(root, [`${base}/*.${ext}`], ignore)) out.push(`${base}/*.${ext}`);
  return out;
}

/** A package bin as the CLI user: its target in dist/ (build/, lib/, out/) mapped back to the source (`./dist/bin.js` → `src/bin.ts` or `bin.ts`). */
function binSurface(root: string, manifests: string[], modules: string[], ignore: string[]): SurfaceRule | undefined {
  const sources = new Set(listFiles(root, modules, ignore));
  for (const manifest of manifests) {
    const json = readJson<{ bin?: string | Record<string, string> }>(root, manifest);
    const entry = typeof json.bin === "string" ? ["bin", json.bin] : json.bin ? Object.entries(json.bin).sort(([a], [b]) => (a < b ? -1 : 1))[0] : undefined;
    if (!entry) continue;
    const [name, target] = entry as [string, string];
    const dir = manifest === "package.json" ? "" : manifest.slice(0, -"package.json".length);
    const rel = target.replace(/^\.\//, "");
    const bare = rel.replace(/\.[cm]?js$/, "");
    const stems = [bare.replace(/^(dist|build|lib|out)\//, "src/"), bare.replace(/^(dist|build|lib|out)\/(src\/)?/, ""), bare];
    const candidates = [...stems.flatMap((s) => ["ts", "mts", "cts", "tsx", "js", "mjs", "cjs"].map((ext) => `${dir}${s}.${ext}`)), `${dir}${rel}`];
    const module = candidates.find((f) => sources.has(f));
    if (!module) continue;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { id: "cli-user", label: "CLI user", direction: "in", file: { path: manifest, pattern: `"${esc(name)}":\\s*"${esc(target)}"`, module } };
  }
  return undefined;
}

/**
 * A config for a TypeScript or JavaScript repository that has none: its workspace packages (pnpm-workspace.yaml, or the
 * `workspaces` of package.json, or the repository as one package; or `workspaces` when given), each package's `src/` (or
 * the whole package when it has no `src/`), the extensions actually present, SQL migrations in `migrations/`, the bin of a
 * package as the CLI user, and the default surfaces. No routes or other entry points: those need a config file.
 */
export function deriveConfig(root: string, workspaces = detectWorkspaces(root), ignore = [...DEFAULT_IGNORE, ...workspaces.ignore]): ArchConfig {
  const manifests = workspaces.globs.map(manifestGlob);
  const modules = workspaces.globs.flatMap((glob) => moduleGlobs(root, glob, ignore));
  const migrations = workspaces.globs.map((pkg) => under(pkg, "migrations/*.sql")).filter((g) => any(root, [g], ignore));
  const extraSources = [...new Set(["tsconfig.json", ...workspaces.globs.map((pkg) => under(pkg, "tsconfig.json"))])];
  const cli = binSurface(root, listFiles(root, manifests, ignore), modules, ignore);
  return {
    packages: workspaces.globs,
    modules,
    migrations,
    extraSources,
    ignore,
    entries: { routes: [] },
    surfaces: [...(cli ? [cli] : []), ...DEFAULT_SURFACES],
    outDir: "docs/architecture",
    views: {
      system: { sources: [...manifests, ...modules, ...migrations], maxNodes: 15 },
      packages: { sources: [...manifests, ...modules], maxNodes: 15 },
    },
    commands: DEFAULT_COMMANDS,
  };
}

const KEYS = new Set(["packages", "modules", "migrations", "extraSources", "ignore", "entries", "surfaces", "outDir", "views", "flows", "commands"]);
const LISTS = ["packages", "modules", "migrations", "extraSources", "ignore"] as const;
const OBJECTS = ["entries", "views", "commands"] as const;
const isObject = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Throws when the file is not an object of known keys with values of the right shape. */
function validate(file: unknown, name: string): asserts file is Record<string, unknown> {
  if (!isObject(file)) throw new Error(`${name}: must be a JSON object`);
  const f = file as Record<string, unknown>;
  const unknown = Object.keys(f).filter((k) => !KEYS.has(k) && !k.startsWith("$"));
  if (unknown.length) throw new Error(`${name}: unknown key${unknown.length === 1 ? "" : "s"} ${unknown.join(", ")} (known: ${[...KEYS].join(", ")})`);
  for (const k of LISTS) {
    const v = f[k];
    if (v !== undefined && !(Array.isArray(v) && v.every((x) => typeof x === "string"))) throw new Error(`${name}: ${k} must be an array of globs`);
  }
  for (const k of OBJECTS) if (f[k] !== undefined && !isObject(f[k])) throw new Error(`${name}: ${k} must be an object`);
  for (const k of ["surfaces", "flows"]) if (f[k] !== undefined && !Array.isArray(f[k])) throw new Error(`${name}: ${k} must be an array`);
  if (f.outDir !== undefined && typeof f.outDir !== "string") throw new Error(`${name}: outDir must be a string`);
}

/** The derived config with the file's keys laid over it (keys starting with `$`, such as `$schema`, are dropped). */
export function mergeConfig(derived: ArchConfig, file: unknown, name = CONFIG_FILE): ArchConfig {
  validate(file, name);
  const own = Object.fromEntries(Object.entries(file).filter(([k]) => !k.startsWith("$"))) as Partial<ArchConfig>;
  const views = (own.views ?? {}) as Partial<ArchConfig["views"]>;
  return {
    ...derived,
    ...own,
    entries: { ...derived.entries, ...own.entries },
    views: { system: { ...derived.views.system, ...views.system }, packages: { ...derived.views.packages, ...views.packages } },
    commands: { ...DEFAULT_COMMANDS, ...own.commands },
  };
}

export interface LoadedConfig {
  config: ArchConfig;
  /** The config file it read (repository-relative), or null when the config is all derived. */
  file: string | null;
}

export function loadConfig(root: string): LoadedConfig {
  if (!existsSync(join(root, CONFIG_FILE))) return { config: deriveConfig(root), file: null };
  const file = readJson<unknown>(root, CONFIG_FILE);
  validate(file, CONFIG_FILE);
  // packages (and ignore) from the file decide what the rest is derived from
  const ws = Array.isArray(file.packages) ? splitGlobs(file.packages as string[], CONFIG_FILE) : detectWorkspaces(root);
  const derived = deriveConfig(root, ws, Array.isArray(file.ignore) ? (file.ignore as string[]) : undefined);
  const config = mergeConfig(derived, file);
  // the config shapes every generated file, so it is a source: editing it makes check report facts.json stale
  if (!config.extraSources.includes(CONFIG_FILE)) config.extraSources = [...config.extraSources, CONFIG_FILE];
  return { config, file: CONFIG_FILE };
}
