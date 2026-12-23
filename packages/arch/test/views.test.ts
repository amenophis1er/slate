import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FactGraph } from "../src/extract.js";
import { type Generated, generate, writeGenerated } from "../src/generate.js";
import { parseMermaid, readMeta, validateView } from "../src/validate.js";
import { packagesView, renderView, systemView } from "../src/views.js";
import { fixtureConfig, fixtureRepo } from "./helpers.js";

let repo: ReturnType<typeof fixtureRepo>;
let out: Generated;
let facts: FactGraph;
const SYSTEM = "docs/architecture/system.md";
const PACKAGES = "docs/architecture/packages.md";

beforeAll(() => {
  repo = fixtureRepo();
  out = generate(repo.root, fixtureConfig);
  facts = out.facts;
  writeGenerated(repo.root, out);
});
afterAll(() => repo.cleanup());

describe("system view", () => {
  it("draws packages and surfaces with edges taken from the facts", () => {
    const v = out.views.system;
    expect(v.nodes.map((n) => n.id)).toEqual(["pkg_mini_core", "pkg_mini_server", "pkg_mini_cli", "ext_cli_user", "ext_sqlite"]);
    const edges = v.edges.map((e) => `${e.from} -> ${e.to}: ${e.label}`);
    expect(edges).toEqual([
      "ext_cli_user -> pkg_mini_cli: via bin.ts",
      "pkg_mini_cli -> pkg_mini_core: type imports ×1",
      "pkg_mini_cli -> pkg_mini_server: HTTP /api/things",
      "pkg_mini_cli -> pkg_mini_server: package.json only",
      "pkg_mini_core -> ext_sqlite: via store.ts",
      "pkg_mini_server -> pkg_mini_core: imports ×1",
    ]);
    expect(v.nodes.find((n) => n.id === "pkg_mini_core")?.detail).toBe("3 modules · 2 SSE event types · 2 tables");
  });

  it("passes its own validation, with links that resolve", () => {
    expect(validateView(out.files[SYSTEM]!, SYSTEM, facts, repo.root)).toEqual([]);
    const m = parseMermaid(out.files[SYSTEM]!)!;
    expect(m.clicks.get("pkg_mini_core")).toBe("../../packages/core/");
    expect(m.clicks.get("ext_sqlite")).toBe("../../packages/core/src/store.ts#L3");
  });
});

describe("packages view", () => {
  it("groups modules by directory and draws entry-point modules on their own first", () => {
    const v = out.views.packages;
    expect(v.nodes.length).toBeLessThanOrEqual(15);
    const own = v.nodes.filter((n) => n.id.startsWith("mod_")).map((n) => n.label);
    // args.ts, api.ts, app.ts, events.ts and tools.ts declare entry points; each leaves another module in its directory
    expect(own).toEqual(expect.arrayContaining(["src/events.ts", "src/api.ts", "src/args.ts", "src/tools.ts"]));
    expect(validateView(out.files[PACKAGES]!, PACKAGES, facts, repo.root)).toEqual([]);
  });

  it("collapses to directories when the node budget is small", () => {
    const v = packagesView(facts, 3);
    expect(v.nodes.map((n) => n.id)).toEqual(["dir_packages_core_src", "dir_packages_server_src", "dir_packages_cli_src"]);
    expect(v.edges.every((e) => e.from !== e.to)).toBe(true);
  });

  it("is byte-identical when regenerated from the same facts", () => {
    const sources = (file: string) => readMeta(out.files[file]!)!.sources;
    expect(renderView(packagesView(facts, 15), "docs/architecture", sources(PACKAGES))).toBe(out.files[PACKAGES]);
    expect(renderView(systemView(facts, 15), "docs/architecture", sources(SYSTEM))).toBe(out.files[SYSTEM]);
  });
});

describe("validateView", () => {
  const md = () => out.files[SYSTEM]!;
  const inMermaid = (text: string, extra: string) => text.replace("\n```\n", `\n${extra}\n\`\`\`\n`);

  it("rejects an edge that is not in the fact graph", () => {
    const bad = inMermaid(md(), "  pkg_mini_core --> pkg_mini_cli");
    expect(validateView(bad, SYSTEM, facts)).toEqual(["edge pkg_mini_core --> pkg_mini_cli is not in the fact graph"]);
  });

  it("rejects an edge whose fact is of a kind the view may not draw", () => {
    // core contains its modules (a `contains` fact) but the view only draws dependency-like kinds
    const meta = readMeta(md())!;
    const bad = md().replace(JSON.stringify(meta, null, 2), JSON.stringify({ ...meta, edgeKinds: ["contains"] }, null, 2));
    expect(validateView(bad, SYSTEM, facts).some((p) => p.endsWith("is not in the fact graph"))).toBe(true);
  });

  it("enforces the node limit", () => {
    const meta = readMeta(md())!;
    const bad = md().replace(JSON.stringify(meta, null, 2), JSON.stringify({ ...meta, maxNodes: 4 }, null, 2));
    expect(validateView(bad, SYSTEM, facts)).toEqual(["5 nodes, more than the limit of 4"]);
  });

  it("requires a click link on every node, to a file that exists", () => {
    const noClick = md().replace(/^ {2}click ext_sqlite .*\n/m, "");
    expect(validateView(noClick, SYSTEM, facts)).toEqual(["node ext_sqlite has no click link"]);
    const dangling = md().replace('click ext_sqlite "../../packages/core/src/store.ts#L3"', 'click ext_sqlite "../../packages/core/src/gone.ts"');
    expect(validateView(dangling, SYSTEM, facts, repo.root)).toEqual(["node ext_sqlite links to ../../packages/core/src/gone.ts, which does not exist"]);
  });

  it("requires every node to stand for fact nodes, each drawn once", () => {
    const meta = readMeta(md())!;
    const nodes = { ...meta.nodes, ext_sqlite: { ids: ["surface:sqlite", "module:packages/core/src/store.ts"] } };
    const overlap = md().replace(JSON.stringify(meta, null, 2), JSON.stringify({ ...meta, nodes }, null, 2));
    expect(validateView(overlap, SYSTEM, facts)).toEqual(["fact node module:packages/core/src/store.ts is drawn by both pkg_mini_core and ext_sqlite"]);
    const ghost = inMermaid(md(), '  ghost["Ghost"]\n  click ghost "../../packages/"');
    expect(validateView(ghost, SYSTEM, facts)).toEqual(["node ghost has no selector in the metadata"]);
  });
});

describe("the committed views of this repository", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const committed = JSON.parse(readFileSync(join(root, "docs/architecture/facts.json"), "utf8")) as FactGraph;

  it.each([SYSTEM, PACKAGES])("%s is sound against the committed facts.json", (file) => {
    const text = readFileSync(join(root, file), "utf8");
    expect(validateView(text, file, committed, root)).toEqual([]);
    // The limits of .slate/arch.json: one box per directory takes 16 here.
    expect(parseMermaid(text)!.nodes.length).toBeLessThanOrEqual(file === PACKAGES ? 16 : 15);
  });
});
