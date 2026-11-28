import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FactGraph, extractFacts, externalName, parseEvidence, serializeFacts } from "../src/extract.js";
import { fixtureConfig, fixtureRepo } from "./helpers.js";

let repo: ReturnType<typeof fixtureRepo>;
let facts: FactGraph;

beforeAll(() => {
  repo = fixtureRepo();
  facts = extractFacts(repo.root, fixtureConfig);
});
afterAll(() => repo.cleanup());

const node = (id: string) => facts.nodes.find((n) => n.id === id);
const edge = (from: string, to: string, kind: string) => facts.edges.find((e) => e.from === from && e.to === to && e.kind === kind);
const mod = (f: string) => `module:packages/${f}`;

describe("extractFacts on the fixture monorepo", () => {
  it("finds the workspace packages, leaving ignored ones out", () => {
    expect(facts.nodes.filter((n) => n.kind === "package").map((n) => n.id)).toEqual(["package:@mini/core", "package:@mini/server", "package:mini-cli"]);
    expect(node("package:@mini/core")?.evidence).toEqual(["packages/core/package.json:2"]);
    expect(facts.nodes.some((n) => n.id.includes("ignored"))).toBe(false);
  });

  it("records workspace dependencies from package.json with their lines, skipping npm packages", () => {
    expect(edge("package:@mini/server", "package:@mini/core", "depends")).toMatchObject({ section: "dependencies", evidence: ["packages/server/package.json:11"] });
    expect(edge("package:mini-cli", "package:@mini/server", "depends")).toMatchObject({ section: "devDependencies", evidence: ["packages/cli/package.json:9"] });
    expect(facts.edges.some((e) => e.to.includes("left-pad"))).toBe(false);
  });

  it("resolves relative and workspace imports through the compiler", () => {
    // a multi-line import is evidenced where the statement starts
    expect(edge(mod("server/src/api.ts"), mod("core/src/index.ts"), "imports")).toMatchObject({ detail: ["@mini/core"], evidence: ["packages/server/src/api.ts:1"] });
    expect(edge(mod("server/src/app.ts"), mod("server/src/api.ts"), "imports")?.evidence).toEqual(["packages/server/src/app.ts:1"]);
    // re-exports are imports too
    expect(edge(mod("core/src/index.ts"), mod("core/src/store.ts"), "imports")).toBeDefined();
    expect(edge(mod("core/src/index.ts"), mod("core/src/events.ts"), "imports")?.typeOnly).toBe(true);
  });

  it("flags type-only and dynamic imports", () => {
    const typeImport = edge(mod("cli/src/bin.ts"), mod("core/src/index.ts"), "imports");
    expect(typeImport).toMatchObject({ typeOnly: true, detail: ["@mini/core"] });
    expect(edge(mod("cli/src/bin.ts"), mod("cli/src/tools.ts"), "imports")).toMatchObject({ dynamic: true, evidence: ["packages/cli/src/bin.ts:14"] });
    expect(edge(mod("cli/src/bin.ts"), mod("cli/src/args.ts"), "imports")?.typeOnly).toBeUndefined();
  });

  it("keeps line numbers right after non-ASCII text", () => {
    expect(edge(mod("core/src/store.ts"), "external:node:sqlite", "imports")?.evidence).toEqual(["packages/core/src/store.ts:3"]);
    expect(edge(mod("core/src/store.ts"), mod("core/src/events.ts"), "imports")?.evidence).toEqual(["packages/core/src/store.ts:4"]);
  });

  it("ignores asset imports and reports nothing unresolved", () => {
    expect(facts.unresolved).toEqual([]);
    expect(facts.edges.some((e) => e.detail?.some((d) => d.endsWith(".css")))).toBe(false);
  });

  it("extracts CLI commands with the line that handles them", () => {
    expect(node("cli:start")?.evidence).toEqual(["packages/cli/src/args.ts:2", "packages/cli/src/bin.ts:10"]);
    expect(node("cli:stop")?.evidence).toEqual(["packages/cli/src/args.ts:3", "packages/cli/src/bin.ts:13"]);
    expect(edge(mod("cli/src/args.ts"), "cli:start", "declares")).toBeDefined();
  });

  it("extracts HTTP routes under their mount prefix, skipping wildcards", () => {
    const routes = facts.nodes.filter((n) => n.kind === "http-route");
    expect(routes.map((r) => [r.id, r.evidence])).toEqual([
      ["route:GET /api/things", ["packages/server/src/api.ts:11"]],
      ["route:GET /health", ["packages/server/src/app.ts:4"]],
      ["route:POST /api/things/:id", ["packages/server/src/api.ts:12"]],
    ]);
  });

  it("extracts MCP tools, SSE event types and SQL tables", () => {
    expect(node("mcp:list_things")?.evidence).toEqual(["packages/cli/src/tools.ts:3"]);
    expect(node("mcp:add_thing")?.evidence).toEqual(["packages/cli/src/tools.ts:5"]);
    expect(node("event:thing.created")?.evidence).toEqual(["packages/core/src/events.ts:2"]);
    expect(node("event:thing.deleted")?.evidence).toEqual(["packages/core/src/events.ts:3"]);
    expect(node("table:things")?.evidence).toEqual(["packages/core/migrations/0001_init.sql:1"]);
    expect(node("table:notes")?.evidence).toEqual(["packages/core/migrations/0001_init.sql:5"]);
    expect(edge("migration:packages/core/migrations/0001_init.sql", "table:notes", "declares")).toBeDefined();
  });

  it("links HTTP clients to the package serving the path", () => {
    expect(edge(mod("cli/src/bin.ts"), "package:@mini/server", "http")).toMatchObject({ detail: ["/api/things"], evidence: ["packages/cli/src/bin.ts:11"] });
  });

  it("connects surfaces from imports and file patterns, and drops surfaces without evidence", () => {
    expect(edge(mod("core/src/store.ts"), "surface:sqlite", "uses")?.evidence).toEqual(["packages/core/src/store.ts:3"]);
    expect(edge("surface:cli-user", mod("cli/src/bin.ts"), "invokes")?.evidence).toEqual(["packages/cli/package.json:5"]);
    expect(node("surface:nobody")).toBeUndefined();
  });

  it("gives every node and edge evidence that points at a real line", () => {
    const lineCount = new Map<string, number>();
    const check = (ref: string) => {
      const { file, line } = parseEvidence(ref);
      if (!lineCount.has(file)) lineCount.set(file, readFileSync(join(repo.root, file), "utf8").split("\n").length);
      expect(line).toBeGreaterThanOrEqual(1);
      expect(line).toBeLessThanOrEqual(lineCount.get(file)!);
    };
    for (const n of facts.nodes) {
      expect(n.evidence.length, n.id).toBeGreaterThan(0);
      n.evidence.forEach(check);
    }
    for (const e of facts.edges) {
      expect(e.evidence.length, `${e.from} -> ${e.to}`).toBeGreaterThan(0);
      e.evidence.forEach(check);
    }
  });

  it("is deterministic and sorted", () => {
    const again = extractFacts(repo.root, fixtureConfig);
    expect(serializeFacts(again)).toBe(serializeFacts(facts));
    const ids = facts.nodes.map((n) => n.id);
    expect(ids).toEqual([...ids].sort());
    const keys = facts.edges.map((e) => `${e.from}\0${e.to}\0${e.kind}`);
    expect(keys).toEqual([...keys].sort());
    expect(JSON.parse(serializeFacts(facts))).toEqual(facts);
  });

  it("records the sources it read with per-file hashes", () => {
    expect(Object.keys(facts.sources.files)).toContain("packages/core/migrations/0001_init.sql");
    expect(Object.keys(facts.sources.files).some((f) => f.startsWith("packages/ignored/"))).toBe(false);
    expect(facts.sources.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(facts.sources.commit).toBeNull(); // the fixture copy is not a git repository
  });
});

describe("externalName", () => {
  it("names npm packages and builtins", () => {
    expect(externalName("zod")).toBe("zod");
    expect(externalName("@scope/pkg/sub/path.js")).toBe("@scope/pkg");
    expect(externalName("fs")).toBe("node:fs");
    expect(externalName("node:sqlite")).toBe("node:sqlite");
  });
});
