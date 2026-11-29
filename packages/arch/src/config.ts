/**
 * What the extractor looks at. Everything is a path or glob relative to the repository root, so the same code runs on any
 * repository: one with a config file (`.slate/arch.json`, see `load.ts`; this repository's is there) or one whose config
 * `deriveConfig` works out from its workspace layout, and on test fixtures.
 */
import type { FlowSpec } from "./flows.js";

export interface RouteSource {
  /** File holding the router calls, e.g. `api.get("/items", …)`. */
  file: string;
  /** Identifier the routes are registered on (`api` in `api.get(...)`). */
  receiver: string;
  /** Path prefix the router is mounted under (`app.route("/api", api)`). */
  prefix: string;
}

/**
 * An external surface (actor or resource) of the system. Its edges come from rules that point
 * at evidence in the code: an import of a module, or a line matching a pattern.
 */
export interface SurfaceRule {
  id: string;
  label: string;
  /** `in`: the surface drives the module (users, clients). `out`: the module drives it (stores, repos). */
  direction: "in" | "out";
  /** Modules importing one of these specifiers (exactly) are connected to the surface. */
  imports?: string[];
  /** Modules containing a line matching this regular expression are connected. */
  pattern?: string;
  /**
   * A line in a non-module file (e.g. `index.html`, `package.json`) matching `pattern`
   * connects the surface to `module`; the matching line is the evidence.
   */
  file?: { path: string; pattern: string; module: string };
}

export interface ViewConfig {
  /** Source globs the view depends on; a change to a matching file makes the view stale. */
  sources: string[];
  maxNodes: number;
  /** The paragraph under the view's title (each view has a generic default). */
  intro?: string;
}

/** The commands the generated files name for regenerating and checking them. */
export interface ArchCommands {
  generate: string;
  check: string;
  verify: string;
}

export interface ArchConfig {
  /** Globs of package directories (each with a package.json); `.` is the repository root. */
  packages: string[];
  /** Globs of modules (TypeScript or JavaScript sources) to put in the graph. */
  modules: string[];
  /** Globs of SQL migrations whose `CREATE TABLE` statements become table nodes. */
  migrations: string[];
  /** Extra files read for evidence (surface rules); listed so the stale check sees them change. */
  extraSources: string[];
  /** Paths (globs) excluded from everything above. */
  ignore: string[];
  entries: {
    cli?: { file: string; typeName: string; dispatchFile?: string };
    routes: RouteSource[];
    mcpTools?: { file: string; callee: string };
    events?: { file: string; typeName: string };
  };
  surfaces: SurfaceRule[];
  /** Directory (relative to root) that receives facts.json and the views. */
  outDir: string;
  views: { system: ViewConfig; packages: ViewConfig };
  /**
   * Hand-authored flow views (sequence diagrams), each written to `<outDir>/<name>.md` and checked against the code.
   * When the code moves, fix the evidence in the config file rather than in the generated file.
   */
  flows?: FlowSpec[];
  /** Default: `slate arch generate`, `slate arch check` and `slate arch verify`. */
  commands?: ArchCommands;
}

/** The config file, relative to the repository root. */
export const CONFIG_FILE = ".slate/arch.json";

export const DEFAULT_COMMANDS: ArchCommands = { generate: "slate arch generate", check: "slate arch check", verify: "slate arch verify" };

export const commandsOf = (config: ArchConfig): ArchCommands => config.commands ?? DEFAULT_COMMANDS;

/** The glob of a package's manifest; `.` (the repository root as the only package) is `package.json`. */
export const manifestGlob = (pkg: string): string => (pkg === "." ? "package.json" : `${pkg}/package.json`);
