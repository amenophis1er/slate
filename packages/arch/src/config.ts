/**
 * What the extractor looks at. Everything is a path or glob relative to the repository root,
 * so the same code runs on this repository (`slateConfig`) and on test fixtures.
 */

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
}

export interface ArchConfig {
  /** Globs of package directories (each with a package.json). */
  packages: string[];
  /** Globs of modules (TypeScript sources) to put in the graph. */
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
}

export const slateConfig: ArchConfig = {
  packages: ["packages/*"],
  modules: ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx"],
  migrations: ["packages/core/migrations/*.sql"],
  extraSources: ["packages/*/tsconfig.json", "packages/ui/index.html"],
  // The extractor describes the product; it leaves itself out so its own changes never stale the views.
  ignore: ["packages/arch/**"],
  entries: {
    cli: { file: "packages/cli/src/args.ts", typeName: "Command", dispatchFile: "packages/cli/src/bin.ts" },
    routes: [
      { file: "packages/server/src/api.ts", receiver: "api", prefix: "/api" },
      { file: "packages/server/src/app.ts", receiver: "app", prefix: "" },
    ],
    mcpTools: { file: "packages/mcp/src/tools.ts", callee: "tool" },
    events: { file: "packages/core/src/events.ts", typeName: "EventType" },
  },
  surfaces: [
    { id: "cli-user", label: "CLI user", direction: "in", file: { path: "packages/cli/package.json", pattern: '"slate":\\s*"\\./dist/bin\\.js"', module: "packages/cli/src/bin.ts" } },
    { id: "browser", label: "Browser", direction: "in", file: { path: "packages/ui/index.html", pattern: 'src="/src/main\\.tsx"', module: "packages/ui/src/main.tsx" } },
    {
      id: "mcp-client",
      label: "MCP client (coding agent)",
      direction: "in",
      imports: ["@modelcontextprotocol/sdk/server/stdio.js", "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"],
    },
    { id: "sqlite", label: "SQLite database", direction: "out", imports: ["node:sqlite"] },
    { id: "git", label: "Git repositories", direction: "out", imports: ["isomorphic-git"], pattern: 'git\\("git",' },
  ],
  outDir: "docs/architecture",
  views: {
    system: {
      sources: ["packages/*/package.json", "packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "packages/core/migrations/*.sql", "packages/ui/index.html"],
      maxNodes: 15,
    },
    packages: {
      sources: ["packages/*/package.json", "packages/*/src/**/*.ts", "packages/*/src/**/*.tsx"],
      maxNodes: 15,
    },
  },
};
