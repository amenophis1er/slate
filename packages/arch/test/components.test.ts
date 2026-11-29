import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check } from "../src/check.js";
import { run } from "../src/cli.js";
import { type ComponentsDoc, cleanComponents, parseComponents, renderComponents, verifyComponents } from "../src/components.js";
import type { FactGraph } from "../src/extract.js";
import { generate, writeGenerated } from "../src/generate.js";
import { fixtureConfig, fixtureRepo } from "./helpers.js";

const JSON_FILE = "docs/architecture/components.json";
const MD_FILE = "docs/architecture/components.md";

let repo: ReturnType<typeof fixtureRepo>;
const at = (p: string) => join(repo.root, p);
const facts = () => JSON.parse(readFileSync(at("docs/architecture/facts.json"), "utf8")) as FactGraph;
const capture = () => {
  const lines: string[] = [];
  return { lines, out: { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
};
const reasons = () => check(repo.root, fixtureConfig).map((p) => `${p.file}: ${p.reason}`);

/** What the synthesizer agent might propose for the fixture: three good edges, one with a wrong citation, two it made up. */
const proposal = (): ComponentsDoc => ({
  schema: 1,
  components: [
    { id: "server-api", label: "HTTP API", package: "@mini/server", purpose: "Routes for things", files: ["packages/server/src/api.ts"] },
    { id: "cli", label: "CLI", package: "mini-cli", purpose: "The mini command", files: ["packages/cli/src/**"] },
    { id: "core", label: "Core", package: "@mini/core", purpose: "Store and events", files: ["packages/core/src/*.ts"] },
  ],
  edges: [
    { from: "server-api", to: "core", label: "opens the store", evidence: ["packages/server/src/api.ts:1"] },
    { from: "cli", to: "server-api", label: "GET /api/things", evidence: ["packages/cli/src/bin.ts:99"] },
    { from: "core", to: "surface:sqlite", label: "keeps things", evidence: ["packages/core/src/store.ts:3"] },
    { from: "core", to: "cli", label: "calls back", evidence: ["packages/core/src/store.ts:1"] },
    { from: "cli", to: "nowhere", label: "?", evidence: [] },
  ],
});

beforeEach(() => {
  repo = fixtureRepo();
  writeGenerated(repo.root, generate(repo.root, fixtureConfig));
});
afterEach(() => repo.cleanup());

describe("verifyComponents", () => {
  it("keeps the edges facts.json supports and drops the rest, saying why", () => {
    const v = verifyComponents(proposal(), facts());
    expect(v.problems).toEqual([]);
    expect(v.members.get("core")).toEqual(new Set(["module:packages/core/src/events.ts", "module:packages/core/src/index.ts", "module:packages/core/src/store.ts"]));
    expect(v.edges.map((e) => [e.edge.from, e.edge.to, e.supported, e.problems])).toEqual([
      ["server-api", "core", true, []],
      // the HTTP call is a fact edge to the server package, which reaches its modules
      ["cli", "server-api", true, ["evidence packages/cli/src/bin.ts:99 is not on a fact edge from cli to server-api"]],
      ["core", "surface:sqlite", true, []],
      ["core", "cli", false, ["no fact edge from core to cli in facts.json"]],
      ["cli", "nowhere", false, ["nowhere is neither a component nor a node of facts.json"]],
    ]);
    // a wrong citation is replaced by the facts' own evidence
    expect(v.edges[1]!.evidence).toEqual(["packages/cli/src/bin.ts:11"]);
    expect(v.edges[0]!.evidence).toEqual(["packages/server/src/api.ts:1"]);
  });

  it("flags components whose globs match nothing, that overlap, or sit in another package", () => {
    const doc = proposal();
    doc.components.push(
      { id: "Bad_Id", label: "x", purpose: "x", files: ["packages/nothing/**"] },
      { id: "store", label: "Store", package: "@mini/server", purpose: "x", files: ["packages/core/src/store.ts"] },
    );
    expect(verifyComponents(doc, facts()).problems).toEqual([
      "component Bad_Id: the id must be lowercase letters, digits and -",
      "component Bad_Id: packages/nothing/** matches no module in facts.json",
      "component store: packages/core/src/store.ts is in @mini/core, not @mini/server",
      "component store: packages/core/src/store.ts is also in component core",
    ]);
  });

  it("only takes edges between components, surfaces, externals and packages", () => {
    const doc = proposal();
    doc.edges = [
      { from: "cli", to: "route:GET /api/things", label: "x", evidence: [] },
      { from: "core", to: "core", label: "x", evidence: [] },
      { from: "package:mini-cli", to: "core", label: "type imports", evidence: [] },
    ];
    expect(verifyComponents(doc, facts()).edges.map((e) => [e.supported, e.problems])).toEqual([
      [false, ["route:GET /api/things is a http-route; name a component, surface, external or package"]],
      [false, ["an edge from a component to itself"]],
      [true, ["no evidence"]],
    ]);
  });

  it("rejects an edge between a component and its own package, duplicate ids and unknown packages", () => {
    const doc = proposal();
    doc.components.push(
      { id: "cli", label: "again", purpose: "x", files: ["packages/cli/src/bin.ts"] },
      { id: "surface:sqlite", label: "clash", purpose: "x", files: ["packages/cli/src/bin.ts"] },
      { id: "ghost", label: "Ghost", package: "@mini/ghost", purpose: "x", files: ["packages/server/src/app.ts"] },
    );
    doc.edges = [{ from: "core", to: "package:@mini/core", label: "x", evidence: [] }];
    const v = verifyComponents(doc, facts());
    expect(v.problems).toEqual([
      "component cli: the id is used twice",
      "component surface:sqlite: the id must be lowercase letters, digits and -",
      "component surface:sqlite: the id is used twice",
      "component ghost: package @mini/ghost is not in facts.json",
      "component ghost: packages/server/src/app.ts is in @mini/server, not @mini/ghost",
    ]);
    expect(v.edges[0]!.problems).toEqual(["core and package:@mini/core overlap (a component and its own package?)"]);
  });
});

/** A hand-made fact graph: `a` imports `b` by package name (unresolved) and calls `c`'s routes; `c` reaches `b` only by depends and contains. */
function syntheticFacts(): FactGraph {
  const mod = (file: string, pkg: string) => ({ id: `module:${file}`, kind: "module" as const, label: file, package: pkg, file, evidence: [`${file}:1`] });
  const pkg = (name: string) => ({ id: `package:${name}`, kind: "package" as const, label: name, package: name, evidence: [`${name}/package.json:2`] });
  return {
    schema: 1,
    generator: "@slate/arch",
    sources: { globs: [], ignore: [], commit: null, hash: "h", files: {} },
    counts: { nodes: {}, edges: {} },
    nodes: [pkg("a"), pkg("b"), pkg("c"), mod("a/main.ts", "a"), mod("b/one.ts", "b"), mod("b/two.ts", "b"), mod("c/api.ts", "c")],
    edges: [
      { from: "package:c", to: "package:b", kind: "depends", evidence: ["c/package.json:5"] },
      { from: "package:c", to: "module:b/one.ts", kind: "contains", evidence: ["b/one.ts:1"] },
      { from: "module:a/main.ts", to: "package:b", kind: "imports", evidence: ["a/main.ts:1"] },
      { from: "module:a/main.ts", to: "package:c", kind: "http", evidence: ["a/main.ts:4"] },
    ],
    unresolved: [],
  };
}

describe("verifyComponents on a hand-made fact graph", () => {
  const doc = (edges: ComponentsDoc["edges"]): ComponentsDoc => ({
    schema: 1,
    components: [
      { id: "a-main", label: "Main", package: "a", purpose: "x", files: ["a/**"] },
      { id: "b-one", label: "One", package: "b", purpose: "x", files: ["b/one.ts"] },
      { id: "c-api", label: "API", package: "c", purpose: "x", files: ["c/**"] },
    ],
    edges,
  });
  const verdict = (edges: ComponentsDoc["edges"]) => verifyComponents(doc(edges), syntheticFacts()).edges.map((e) => [e.edge.to, e.supported]);

  it("counts only import, http and surface edges, not depends or contains", () => {
    expect(verdict([{ from: "package:c", to: "b-one", label: "contains", evidence: [] }])).toEqual([["b-one", false]]);
    expect(verdict([{ from: "package:c", to: "package:b", label: "depends", evidence: [] }])).toEqual([["package:b", false]]);
  });

  it("lets an import by package name back an edge to the package only, and an HTTP call reach the package's components", () => {
    expect(
      verdict([
        { from: "a-main", to: "b-one", label: "x", evidence: [] },
        { from: "a-main", to: "package:b", label: "x", evidence: [] },
        { from: "a-main", to: "c-api", label: "x", evidence: [] },
      ]),
    ).toEqual([
      ["b-one", false],
      ["package:b", true],
      ["c-api", true],
    ]);
  });
});

describe("parseComponents", () => {
  it("names the first bad value", () => {
    expect(() => parseComponents('{"schema":1,"components":[{"id":"a","label":"","purpose":"p","files":["x"]}],"edges":[]}')).toThrow(
      "components.json: components[0].label must be a non-empty string",
    );
    expect(() => parseComponents('{"schema":1,"components":[{"id":"a","label":"A","package":3,"purpose":"p","files":["x"]}],"edges":[]}')).toThrow(
      "components.json: components[0].package must be a string",
    );
    expect(() => parseComponents('{"schema":1,"components":[],"edges":[{"from":"a","label":"l","evidence":[]}]}')).toThrow("components.json: edges[0].to must be a non-empty string");
    expect(() => parseComponents("[]")).toThrow("components.json: the document must be an object");
    expect(() => parseComponents('{"schema":2}')).toThrow("components.json: schema must be 1");
    expect(() => parseComponents('{"schema":1,"components":[{"id":"a","label":"A","purpose":"p","files":[]}],"edges":[]}')).toThrow(
      "components.json: components[0].files must be a non-empty array of globs",
    );
    expect(() => parseComponents('{"schema":1,"components":[],"edges":[{"from":"a","to":"b","label":"l"}]}', "x.json")).toThrow(
      "x.json: edges[0].evidence must be an array of file:line references",
    );
  });
});

describe("renderComponents", () => {
  it("draws the components by package, the outside nodes they reach, and the evidence links", () => {
    const f = facts();
    const clean = cleanComponents(proposal(), verifyComponents(proposal(), f), f);
    expect(clean.edges.map((e) => `${e.from}->${e.to}`)).toEqual(["cli->server-api", "core->surface:sqlite", "server-api->core"]);
    expect(clean.facts).toBe(f.sources.hash);
    const md = renderComponents(clean, verifyComponents(clean, f), f, "docs/architecture");
    expect(md).toContain('  subgraph sg_mini_core["@mini/core"]\n    c_core["Core"]\n  end');
    expect(md).toContain('  x_surface_sqlite[("SQLite")]');
    expect(md).toContain('  c_cli -->|"GET /api/things"| c_server_api');
    expect(md).toContain('  click c_core "../../packages/core/src/events.ts"');
    expect(md).toContain("| Core | @mini/core | Store and events | `packages/core/src/*.ts` (3 modules) |");
    expect(md).toContain("| CLI | HTTP API | GET /api/things | 1 | [packages/cli/src/bin.ts:11](../../packages/cli/src/bin.ts#L11) |");
    expect(md).toContain("rendered by `slate arch verify --write`");
  });
});

describe("the verify command and check", () => {
  it("reports without --write; with it, drops the unsupported edges and writes both files, which check then accepts", () => {
    writeFileSync(at(JSON_FILE), JSON.stringify(proposal()));
    const dry = capture();
    expect(run(["verify", "--root", repo.root], fixtureConfig, dry.out)).toBe(1);
    expect(dry.lines).toEqual([
      "evidence: cli -> server-api: evidence packages/cli/src/bin.ts:99 is not on a fact edge from cli to server-api",
      "unsupported: core -> cli: no fact edge from core to cli in facts.json",
      "unsupported: cli -> nowhere: nowhere is neither a component nor a node of facts.json",
      "3 components, 3 of 5 edges supported by facts.json; 3 problems",
    ]);
    expect(reasons()).toContain(`${JSON_FILE}: edge core -> cli (unsupported): no fact edge from core to cli in facts.json; fix it or run \`slate arch verify --write\``);

    const wet = capture();
    expect(run(["verify", "--write", "--root", repo.root], fixtureConfig, wet.out)).toBe(0);
    expect(wet.lines.at(-1)).toBe(`wrote ${JSON_FILE} and ${MD_FILE}: 3 components, 3 of 5 edges supported by facts.json`);
    expect(wet.lines[0]).toBe("evidence corrected: cli -> server-api: evidence packages/cli/src/bin.ts:99 is not on a fact edge from cli to server-api (now packages/cli/src/bin.ts:11)");
    const written = parseComponents(readFileSync(at(JSON_FILE), "utf8"));
    expect(written.edges).toHaveLength(3);
    expect(existsSync(at(MD_FILE))).toBe(true);
    expect(reasons()).toEqual([]);
    const again = capture();
    expect(run(["verify", "--root", repo.root], fixtureConfig, again.out)).toBe(0);
    expect(again.lines).toEqual(["3 components, 3 of 3 edges supported by facts.json; no problems"]);
  });

  it("reads a draft from another path and writes the result into the output directory", () => {
    const draft = at("draft.json");
    writeFileSync(draft, JSON.stringify(proposal()));
    expect(run(["verify", draft, "--write", "--root", repo.root], fixtureConfig, capture().out)).toBe(0);
    expect(parseComponents(readFileSync(at(JSON_FILE), "utf8")).edges).toHaveLength(3);
  });

  it("writes nothing while a component is wrong", () => {
    const doc = proposal();
    doc.components[0]!.files = ["packages/server/src/gone.ts"];
    writeFileSync(at(JSON_FILE), JSON.stringify(doc));
    const c = capture();
    expect(run(["verify", "--write", "--root", repo.root], fixtureConfig, c.out)).toBe(1);
    expect(c.lines[0]).toBe(`${JSON_FILE}: component server-api: packages/server/src/gone.ts matches no module in facts.json`);
    expect(c.lines.at(-1)).toMatch(/nothing written$/);
    expect(existsSync(at(MD_FILE))).toBe(false);
  });

  it("check catches a hand-edited components.md and an edge the code stopped supporting", () => {
    writeFileSync(at(JSON_FILE), JSON.stringify(proposal()));
    run(["verify", "--write", "--root", repo.root], fixtureConfig, capture().out);
    appendFileSync(at(MD_FILE), "\nmore\n");
    expect(reasons()).toEqual([`${MD_FILE}: differs from what components.json renders (edited by hand?); fix it or run \`slate arch verify --write\``]);
    const c = capture();
    expect(run(["check", "--root", repo.root], fixtureConfig, c.out)).toBe(1);
    expect(c.lines.at(-1)).toBe("architecture docs: 1 problem; fix components.json or run `slate arch verify --write`");
    rmSync(at(MD_FILE));
    expect(reasons()).toEqual([`${MD_FILE}: missing; fix it or run \`slate arch verify --write\``]);
    run(["verify", "--write", "--root", repo.root], fixtureConfig, capture().out);
    expect(reasons()).toEqual([]);

    // the server stops importing core: facts are regenerated, and the component edge no longer holds
    writeFileSync(at("packages/server/src/api.ts"), 'export const api = { get: (_p: string, _h: () => unknown) => undefined };\napi.get("/things", () => null);\n');
    writeGenerated(repo.root, generate(repo.root, fixtureConfig));
    expect(reasons()).toEqual([
      `${JSON_FILE}: edge server-api -> core (unsupported): no fact edge from server-api to core in facts.json; fix it or run \`slate arch verify --write\``,
    ]);
  });

  it("refuses to verify against a stale facts.json", () => {
    writeFileSync(at(JSON_FILE), JSON.stringify(proposal()));
    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    const c = capture();
    expect(run(["verify", "--root", repo.root], fixtureConfig, c.out)).toBe(1);
    expect(c.lines.at(-1)).toBe("verify needs a current facts.json; run `slate arch generate` first");
  });
});
