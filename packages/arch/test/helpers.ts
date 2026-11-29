import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArchConfig } from "../src/config.js";
import type { FlowSpec } from "../src/flows.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/mini", import.meta.url));

/** A fresh copy of the fixture monorepo with its workspace packages linked into node_modules. */
export function fixtureRepo(): { root: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), "slate-arch-"));
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(join(root, "node_modules/@mini"), { recursive: true });
  symlinkSync(join(root, "packages/core"), join(root, "node_modules/@mini/core"), "dir");
  symlinkSync(join(root, "packages/server"), join(root, "node_modules/@mini/server"), "dir");
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export const fixtureConfig: ArchConfig = {
  packages: ["packages/*"],
  modules: ["packages/*/src/**/*.ts"],
  migrations: ["packages/core/migrations/*.sql"],
  extraSources: ["packages/*/tsconfig.json"],
  ignore: ["packages/ignored/**"],
  entries: {
    cli: { file: "packages/cli/src/args.ts", typeName: "Command", dispatchFile: "packages/cli/src/bin.ts" },
    routes: [
      { file: "packages/server/src/api.ts", receiver: "api", prefix: "/api" },
      { file: "packages/server/src/app.ts", receiver: "app", prefix: "" },
    ],
    mcpTools: { file: "packages/cli/src/tools.ts", callee: "tool" },
    events: { file: "packages/core/src/events.ts", typeName: "EventType" },
  },
  surfaces: [
    { id: "cli-user", label: "CLI user", direction: "in", file: { path: "packages/cli/package.json", pattern: '"mini":', module: "packages/cli/src/bin.ts" } },
    { id: "sqlite", label: "SQLite", direction: "out", imports: ["node:sqlite"] },
    { id: "nobody", label: "Unused surface", direction: "in", imports: ["not-imported-anywhere"] },
  ],
  outDir: "docs/architecture",
  views: {
    system: { sources: ["packages/*/package.json", "packages/*/src/**/*.ts", "packages/core/migrations/*.sql"], maxNodes: 15 },
    packages: { sources: ["packages/*/package.json", "packages/*/src/**/*.ts"], maxNodes: 15 },
  },
};

/** `mini start`: the CLI calls the server, which opens the store. */
export const miniFlow: FlowSpec = {
  name: "flow-start",
  title: "Flow: mini start",
  intro: "The CLI asks the server for its things; the server opens the store.",
  sources: ["packages/*/package.json", "packages/*/src/**/*.ts"],
  participants: [
    { id: "user", label: "CLI user", surface: "cli-user" },
    { id: "bin", label: "cli bin.ts", process: "mini cli", modules: ["packages/cli/src/bin.ts"] },
    { id: "api", label: "server api.ts", process: "mini server", modules: ["packages/server/src/api.ts"] },
    { id: "store", label: "core store.ts", process: "mini server", modules: ["packages/core/src/store.ts"] },
    { id: "db", label: "SQLite", surface: "sqlite" },
  ],
  steps: [
    { from: "user", to: "bin", label: "mini start", evidence: { file: "packages/cli/src/bin.ts", pattern: 'case "start":' } },
    { from: "bin", to: "api", label: "GET /api/things", evidence: { file: "packages/cli/src/bin.ts", pattern: "fetch\\(" }, declares: "route:GET /api/things" },
    { from: "api", to: "store", label: "open(':memory:')", evidence: { file: "packages/server/src/api.ts", pattern: 'open\\(":memory:"\\)' } },
    { from: "store", to: "db", label: "new DatabaseSync(path)", evidence: { file: "packages/core/src/store.ts", pattern: "new DatabaseSync\\(" } },
    { from: "store", to: "api", label: "the database", kind: "reply", evidence: { file: "packages/core/src/store.ts", symbol: "open" } },
    { from: "api", to: "bin", label: "things", kind: "reply", evidence: { file: "packages/server/src/api.ts", pattern: 'api\\.get\\("/things"' } },
  ],
};

export const flowConfig: ArchConfig = { ...fixtureConfig, flows: [miniFlow] };
