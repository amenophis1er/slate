/**
 * What the extractor looks at. Everything is a path or glob relative to the repository root,
 * so the same code runs on this repository (`slateConfig`) and on test fixtures.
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
  /** Hand-authored flow views (sequence diagrams), each written to `<outDir>/<name>.md` and checked against the code. */
  flows?: FlowSpec[];
}

/**
 * `move_item` with a commit, from the coding agent to the open board. `arch:check` verifies every step
 * (see `flows.ts`); when the code moves, fix the evidence here rather than in the generated file.
 */
const moveItemFlow: FlowSpec = {
  name: "flow-move-item",
  title: "Flow: move_item with a commit",
  intro:
    "A coding agent finishes an item: `move_item` with `status: done` and the commit sha goes through the `slate mcp` stdio proxy to the daemon, which resolves the sha in git, then moves the item and attaches the commit in one SQLite transaction, and after the commit publishes `item.moved` (and `ref.added`) to every open board's SSE stream. The board subscribed before the move (steps 1 to 3). The MCP reply (steps 22 to 24) and the SSE write (step 25) are independent: the listener only queues the event, and the stream writes it from its own loop.",
  sources: ["packages/*/package.json", "packages/*/src/**/*.ts", "packages/*/src/**/*.tsx"],
  participants: [
    { id: "agent", label: "Coding agent", surface: "mcp-client" },
    { id: "proxy", label: "cli proxy.ts", process: "slate mcp (stdio proxy)", modules: ["packages/cli/src/proxy.ts", "packages/cli/src/commands.ts"] },
    { id: "http", label: "server app.ts / api.ts", process: "slate daemon", modules: ["packages/server/src/app.ts", "packages/server/src/api.ts"] },
    { id: "tools", label: "mcp tools.ts", process: "slate daemon", modules: ["packages/mcp/src/tools.ts"] },
    { id: "items", label: "core items.ts", process: "slate daemon", modules: ["packages/core/src/services/items.ts"] },
    { id: "refs", label: "core refs.ts", process: "slate daemon", modules: ["packages/core/src/services/refs.ts"] },
    { id: "gitmod", label: "core git.ts", process: "slate daemon", modules: ["packages/core/src/git.ts"] },
    { id: "store", label: "core store.ts", process: "slate daemon", modules: ["packages/core/src/store.ts"] },
    { id: "bus", label: "core events.ts (EventBus)", process: "slate daemon", modules: ["packages/core/src/events.ts"] },
    { id: "sse", label: "server events.ts (SSE)", process: "slate daemon", modules: ["packages/server/src/events.ts"] },
    { id: "repo", label: "Git repositories", surface: "git" },
    { id: "db", label: "SQLite database", surface: "sqlite" },
    { id: "ui", label: "ui live.ts / api.ts", process: "Browser (board UI)", modules: ["packages/ui/src/live.ts", "packages/ui/src/api.ts"] },
  ],
  steps: [
    { from: "ui", to: "http", label: "GET /api/events?workspaceId=… (EventSource)", evidence: { file: "packages/ui/src/live.ts", pattern: "new EventSource\\(" }, declares: "route:GET /api/events" },
    { from: "http", to: "sse", label: "eventStream(c, services)", evidence: { file: "packages/server/src/api.ts", pattern: 'api\\.get\\("/events", \\(c\\) => eventStream\\(' } },
    { from: "sse", to: "bus", label: "events.subscribe(listener)", evidence: { file: "packages/server/src/events.ts", pattern: "services\\.events\\.subscribe\\(" } },
    {
      from: "agent",
      to: "proxy",
      label: "tools/call move_item {item_id, status: done, commit} over stdio",
      evidence: { file: "packages/cli/src/proxy.ts", pattern: "setRequestHandler\\(CallToolRequestSchema" },
    },
    { from: "proxy", to: "proxy", label: "cwd defaults to the agent's working directory", evidence: { file: "packages/cli/src/proxy.ts", pattern: "if \\(args\\.cwd === undefined\\)" } },
    { from: "proxy", to: "http", label: "POST /mcp (streamable HTTP)", evidence: { file: "packages/cli/src/proxy.ts", pattern: "upstream\\.callTool\\(" }, declares: "route:POST /mcp" },
    {
      from: "http",
      to: "tools",
      label: "createMcpServer(services) per request, tools/call",
      evidence: { file: "packages/server/src/app.ts", pattern: "createMcpServer\\(services" },
      declares: "mcp:move_item",
    },
    { from: "tools", to: "items", label: "services.items.move({ id, status, commit, … })", evidence: { file: "packages/mcp/src/tools.ts", pattern: "services\\.items\\.move\\(" } },
    { from: "items", to: "refs", label: "findCommit(sources, sha): the item's project repo first", evidence: { file: "packages/core/src/services/items.ts", pattern: "await refs\\.findCommit\\(" } },
    { from: "refs", to: "gitmod", label: "resolveCommit(path, sha)", evidence: { file: "packages/core/src/services/refs.ts", pattern: "await resolveCommit\\(" } },
    { from: "gitmod", to: "repo", label: "expandOid + readCommit (isomorphic-git, cached per sha)", evidence: { file: "packages/core/src/git.ts", pattern: "git\\.readCommit\\(" } },
    { from: "gitmod", to: "refs", label: "CommitInfo with the full sha, or null", kind: "reply", evidence: { file: "packages/core/src/git.ts", pattern: "return info\\(oid, commit\\.message" } },
    {
      from: "refs",
      to: "items",
      label: "ProjectCommit, or null: invalid_argument, nothing written",
      kind: "reply",
      evidence: { file: "packages/core/src/services/items.ts", pattern: "throw invalid\\(`commit \\$\\{sha\\} was not found" },
    },
    { from: "items", to: "store", label: "moveNow: store.tx(…)", evidence: { file: "packages/core/src/store.ts", symbol: "tx" } },
    { from: "store", to: "db", label: "BEGIN IMMEDIATE", evidence: { file: "packages/core/src/store.ts", pattern: 'exec\\("BEGIN IMMEDIATE"\\)', after: "^\\s*tx<T>\\(" } },
    {
      from: "items",
      to: "refs",
      label: "attachCommit: refs.add a commit ref unless already attached (queues ref.added)",
      evidence: { file: "packages/core/src/services/items.ts", pattern: 'refs\\.add\\(\\{ itemId, type: "commit"' },
    },
    {
      from: "items",
      to: "db",
      label: "UPDATE items SET status, sort_key, completed_at, revision + 1",
      evidence: { file: "packages/core/src/services/items.ts", pattern: '"UPDATE items SET status = \\?' },
    },
    { from: "items", to: "store", label: "ctx.emit(item.moved): queued until COMMIT", evidence: { file: "packages/core/src/services/items.ts", pattern: 'ctx\\.emit\\("item\\.moved"' } },
    { from: "store", to: "db", label: "COMMIT", evidence: { file: "packages/core/src/store.ts", pattern: 'exec\\("COMMIT"\\)', after: "^\\s*tx<T>\\(" } },
    { from: "store", to: "bus", label: "publish each queued event, after COMMIT", evidence: { file: "packages/core/src/store.ts", pattern: "for \\(const event of events\\) this\\.bus" } },
    {
      from: "bus",
      to: "sse",
      label: "listener(item.moved): queued when the stream's workspace matches",
      kind: "callback",
      evidence: { file: "packages/core/src/events.ts", pattern: "listener\\(event\\)" },
      declares: "event:item.moved",
    },
    {
      from: "items",
      to: "tools",
      label: "ItemDetail with the commit ref",
      kind: "reply",
      evidence: { file: "packages/core/src/services/items.ts", pattern: "return withCommits\\(moveNow\\(parsed, found\\.sha\\)\\)" },
    },
    {
      from: "http",
      to: "proxy",
      label: "JSON-RPC result (enableJsonResponse)",
      kind: "reply",
      evidence: { file: "packages/server/src/app.ts", pattern: "enableJsonResponse: true" },
      declares: "route:POST /mcp",
    },
    {
      from: "proxy",
      to: "agent",
      label: "tool result over stdio",
      kind: "reply",
      evidence: { file: "packages/cli/src/commands.ts", pattern: "server\\.connect\\(new StdioServerTransport\\(\\)\\)" },
    },
    {
      from: "sse",
      to: "ui",
      label: "event: item.moved {workspaceId, projectId, id, revision}",
      evidence: { file: "packages/server/src/events.ts", pattern: "stream\\.writeSSE\\(\\{ event: event\\.type" },
    },
    {
      from: "ui",
      to: "ui",
      label: "invalidate overview, board and item queries (batched 30 ms)",
      evidence: { file: "packages/ui/src/live.ts", pattern: "void qc\\.invalidateQueries\\(\\{ queryKey \\}\\)" },
    },
    {
      from: "ui",
      to: "http",
      label: "GET /api/projects/:id/board (react-query refetch)",
      evidence: { file: "packages/ui/src/api.ts", pattern: "board: \\(id: string\\) =>" },
      declares: "route:GET /api/projects/:id/board",
    },
    {
      from: "http",
      to: "ui",
      label: "Board JSON: the card renders in its new column",
      kind: "reply",
      evidence: { file: "packages/server/src/api.ts", pattern: 'api\\.get\\("/projects/:id/board"' },
      declares: "route:GET /api/projects/:id/board",
    },
  ],
};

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
  flows: [moveItemFlow],
};
