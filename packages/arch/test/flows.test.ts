import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check } from "../src/check.js";
import { run } from "../src/cli.js";
import type { FactGraph } from "../src/extract.js";
import { type FlowMeta, type FlowSpec, type FlowStep, renderFlow, validateFlowSpec, verifyFlow } from "../src/flows.js";
import { generate, writeGenerated } from "../src/generate.js";
import { loadConfig } from "../src/load.js";
import { readMeta } from "../src/validate.js";
import { flowConfig, miniFlow } from "./helpers.js";
import { fixtureRepo } from "./helpers.js";

const FLOW = "docs/architecture/flow-start.md";

let repo: ReturnType<typeof fixtureRepo>;
const at = (p: string) => join(repo.root, p);
const facts = () => JSON.parse(readFileSync(at("docs/architecture/facts.json"), "utf8")) as FactGraph;
const withFlow = (flow: FlowSpec) => ({ ...flowConfig, flows: [flow] });
const withSteps = (edit: (steps: FlowStep[]) => FlowStep[]) => ({ ...miniFlow, steps: edit(miniFlow.steps.map((s) => ({ ...s, evidence: { ...s.evidence } }))) });
const regenerate = (config = flowConfig) => writeGenerated(repo.root, generate(repo.root, config));
const flowReasons = (config = flowConfig) => check(repo.root, config).filter((p) => p.file === FLOW).map((p) => p.reason);
const edit = (file: string, from: string, to: string) => writeFileSync(at(file), readFileSync(at(file), "utf8").replace(from, to));

beforeEach(() => {
  repo = fixtureRepo();
  regenerate();
});
afterEach(() => repo.cleanup());

describe("validateFlowSpec", () => {
  it("accepts the fixture's spec", () => {
    expect(validateFlowSpec(miniFlow)).toEqual([]);
  });

  it("names what is wrong with a malformed spec", () => {
    const bad: FlowSpec = {
      ...miniFlow,
      name: "system",
      participants: [
        ...miniFlow.participants,
        { id: "bin", label: "again", process: "mini cli", modules: ["packages/cli/src/args.ts"] },
        { id: "both", label: "both", process: "x", modules: ["packages/cli/src/tools.ts"], surface: "sqlite" },
        { id: "loose", label: "a; b", modules: ["packages/core/src/events.ts"] },
      ],
      steps: [
        { from: "user", to: "ghost", label: "who", evidence: { file: "packages/cli/src/bin.ts", pattern: "x" } },
        { from: "user", to: "db", label: "two surfaces", evidence: { file: "packages/cli/src/bin.ts", pattern: "x" } },
        { from: "bin", to: "api", label: "bad #regex", evidence: { file: "packages/cli/src/bin.ts", pattern: "(" } },
        { from: "bin", to: "api", label: "elsewhere", evidence: { file: "packages/core/src/store.ts", pattern: "open" } },
        { from: "bin", to: "api", label: "neither", evidence: { file: "packages/cli/src/bin.ts" } },
      ],
    };
    expect(validateFlowSpec(bad)).toEqual([
      "flow name 'system' is taken by a generated file",
      "participant bin is declared twice",
      "participants of process 'mini cli' must be listed together",
      "participant both must name either modules or a surface",
      "participant loose: the label may not contain ; # or a line break",
      "participant loose has modules but no process",
      "step 1 (user → ghost): unknown participant ghost",
      "step 2 (user → db): a step needs a module on at least one end",
      "step 2 (user → db): evidence packages/cli/src/bin.ts is not a module of user or db",
      "step 3 (bin → api): the label may not contain ; # or a line break",
      expect.stringMatching(/^step 3 \(bin → api\): evidence pattern is not a regular expression/),
      "step 4 (bin → api): evidence packages/core/src/store.ts is not a module of bin or api",
      "step 5 (bin → api): evidence needs exactly one of pattern or symbol",
    ]);
  });
});

describe("verifyFlow", () => {
  it("resolves each step's evidence line and what backs it", () => {
    const v = verifyFlow(miniFlow, facts(), repo.root);
    expect(v.problems).toEqual([]);
    expect(v.steps).toEqual([
      { evidence: "packages/cli/src/bin.ts:10", backing: "surface:cli-user drives cli/bin.ts" },
      { evidence: "packages/cli/src/bin.ts:11", backing: "crosses processes; HTTP call in facts.json: /api/things; server/api.ts declares route:GET /api/things" },
      { evidence: "packages/server/src/api.ts:11", backing: "imports server/api.ts → core/index.ts → core/store.ts" },
      { evidence: "packages/core/src/store.ts:7", backing: "same module core/store.ts, which uses surface:sqlite" },
      { evidence: "packages/core/src/store.ts:6", backing: "imports server/api.ts → core/index.ts → core/store.ts" },
      { evidence: "packages/server/src/api.ts:11", backing: "crosses processes; HTTP call in facts.json: /api/things" },
    ]);
  });

  it("rejects an in-process call that no import path backs", () => {
    // the store does not import the server, so it cannot call into it
    const reversed = withSteps((s) => [{ ...s[4]!, kind: "call" }]);
    expect(verifyFlow(reversed, facts(), repo.root).problems).toEqual([
      "step 1 (store → api): no import path in facts.json from packages/core/src/store.ts to packages/server/src/api.ts, so this in-process call is not backed",
    ]);
  });

  it("rejects a surface step without the surface's fact edge, and an entry point neither end declares", () => {
    const flow = withSteps((s) => [{ ...s[0]!, to: "api", evidence: { file: "packages/server/src/api.ts", pattern: "api\\.post" } }, { ...s[1]!, declares: "route:GET /api/nothing" }]);
    expect(verifyFlow(flow, facts(), repo.root).problems).toEqual([
      "step 1 (user → api): no fact edge connects surface:cli-user to packages/server/src/api.ts (directly, or through their imports)",
      "step 2 (bin → api): route:GET /api/nothing is not declared by a module of bin or api in facts.json",
    ]);
  });

  it("requires the evidence to match exactly one line, or one after an anchor", () => {
    const flow = withSteps((s) => [
      { ...s[2]!, evidence: { file: "packages/server/src/api.ts", pattern: "=> null" } },
      { ...s[2]!, evidence: { file: "packages/server/src/api.ts", pattern: "=> null", after: 'api\\.post\\(' } },
      { ...s[2]!, evidence: { file: "packages/server/src/api.ts", pattern: "nowhere" } },
      { ...s[2]!, evidence: { file: "packages/server/src/api.ts", pattern: "=> null", after: "nowhere" } },
    ]);
    const v = verifyFlow(flow, facts(), repo.root);
    expect(v.problems).toEqual([
      "step 1 (api → store): evidence /=> null/ matches 2 lines of packages/server/src/api.ts (12, 13); make it match one",
      "step 3 (api → store): evidence /nowhere/ matches no line of packages/server/src/api.ts",
      "step 4 (api → store): evidence anchor /nowhere/ matches no line of packages/server/src/api.ts",
    ]);
    expect(v.steps.map((s) => s.evidence)).toEqual([null, "packages/server/src/api.ts:12", null, null]);
  });

  it("reports participants that are not in the facts", () => {
    const flow = { ...miniFlow, participants: miniFlow.participants.map((p) => (p.id === "db" ? { ...p, surface: "redis" } : p)) };
    expect(verifyFlow(flow, facts(), repo.root).problems).toContain("participant db: surface redis is not in facts.json");
  });
});

describe("renderFlow", () => {
  const md = () => readFileSync(at(FLOW), "utf8");

  it("draws a sequence diagram with process boxes, numbered steps and reply arrows", () => {
    const block = /```mermaid\n([\s\S]*?)\n```/.exec(md())![1]!;
    expect(block.split("\n")).toEqual([
      "sequenceDiagram",
      "  autonumber",
      "  actor user as CLI user",
      "  box transparent mini cli",
      "    participant bin as cli bin.ts",
      "  end",
      "  box transparent mini server",
      "    participant api as server api.ts",
      "    participant store as core store.ts",
      "  end",
      "  participant db as SQLite",
      "  user->>bin: mini start",
      "  bin->>api: GET /api/things",
      "  api->>store: open(':memory:')",
      "  store->>db: new DatabaseSync(path)",
      "  store-->>api: the database",
      "  api-->>bin: things",
    ]);
  });

  it("has the views' header and a step table with file:line links", () => {
    const text = md();
    expect(text).toContain("> Generated by `slate arch generate` from the flow spec");
    expect(text).toMatch(/> Sources: `packages\/\*\/package\.json`, `packages\/\*\/src\/\*\*\/\*\.ts` \(\d+ files, content hash `[0-9a-f]{12}`\)\./);
    expect(text).toContain(
      "| 3 | server api.ts | core store.ts | open(':memory:') | [packages/server/src/api.ts:11](../../packages/server/src/api.ts#L11) | imports server/api.ts → core/index.ts → core/store.ts |",
    );
    expect(text).toContain("| 5 | core store.ts | server api.ts | the database (reply) | [packages/core/src/store.ts:6](../../packages/core/src/store.ts#L6) |");
    const meta = readMeta<FlowMeta>(text)!;
    expect(meta).toMatchObject({ view: "flow-start", flow: true, sources: { globs: miniFlow.sources, commit: null } });
    expect(meta.steps[1]).toEqual({ from: "bin", to: "api", evidence: "packages/cli/src/bin.ts:11" });
  });

  it("is byte-identical when regenerated from the same spec and facts", () => {
    const sources = readMeta<FlowMeta>(md())!.sources;
    expect(renderFlow(miniFlow, verifyFlow(miniFlow, facts(), repo.root), "docs/architecture", sources)).toBe(md());
  });
});

describe("check on a flow", () => {
  it("passes right after generation", () => {
    expect(check(repo.root, flowConfig)).toEqual([]);
  });

  it("renders and checks with the config's own commands", () => {
    const custom = { ...flowConfig, commands: { generate: "npm run arch", check: "npm run arch:check", verify: "npm run arch:verify" } };
    regenerate(custom);
    expect(readFileSync(at(FLOW), "utf8")).toContain("> Generated by `npm run arch` from the flow spec");
    expect(readFileSync(at("docs/architecture/system.md"), "utf8")).toContain("> `npm run arch:check` says whether it is current.");
    expect(check(repo.root, custom)).toEqual([]);
    // the default commands render differently, so the same files are not what that config would write
    expect(flowReasons()).toEqual(["differs from what its spec renders (edited by hand?); run `slate arch generate`"]);
    edit(FLOW, "steps", "Steps!");
    expect(flowReasons(custom)).toEqual(["differs from what its spec renders (edited by hand?); run `npm run arch`"]);
  });

  it("fails when a step's evidence no longer matches", () => {
    edit("packages/server/src/api.ts", 'open(":memory:")', 'open("things.db")');
    expect(flowReasons()).toEqual([
      "stale: sources changed since generation: packages/server/src/api.ts (changed)",
      'step 3 (api → store): evidence /open\\(":memory:"\\)/ matches no line of packages/server/src/api.ts',
    ]);
  });

  it("fails when the code drops the import behind an in-process step, even once regenerated", () => {
    edit("packages/server/src/api.ts", 'import {\n  open,\n} from "@mini/core";', "const open = (_path: string) => null;");
    regenerate();
    expect(flowReasons()).toEqual([
      "step 3 (api → store): no import path in facts.json from packages/server/src/api.ts to packages/core/src/store.ts, so this in-process call is not backed",
      "step 5 (store → api): no import path in facts.json from packages/server/src/api.ts to packages/core/src/store.ts, so this in-process reply is not backed",
    ]);
  });

  it("is stale when a source file changes, even with the evidence intact", () => {
    writeFileSync(at("packages/core/src/events.ts"), 'export type EventType = "thing.created";\n');
    expect(flowReasons()).toEqual(["stale: sources changed since generation: packages/core/src/events.ts (changed)"]);
  });

  it("is stale when the spec changes", () => {
    const changed = withSteps((s) => s.map((x, i) => (i === 0 ? { ...x, label: "mini start --port 1" } : x)));
    expect(flowReasons(withFlow(changed))).toEqual(["stale: its flow spec in the arch config changed since generation; run `slate arch generate`"]);
    regenerate(withFlow(changed));
    expect(flowReasons(withFlow(changed))).toEqual([]);
  });

  it("catches a hand edit and a missing file", () => {
    edit(FLOW, "  bin->>api: GET /api/things", "  bin->>api: GET /api/everything");
    expect(flowReasons()).toEqual(["differs from what its spec renders (edited by hand?); run `slate arch generate`"]);
    rmSync(at(FLOW));
    expect(flowReasons()).toEqual(["missing; run `slate arch generate`"]);
  });

  it("is reported by the check command, and generate says what it wrote", () => {
    const lines: string[] = [];
    const out = { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) };
    expect(run(["generate", "--root", repo.root], flowConfig, out)).toBe(0);
    expect(lines).toContain("wrote docs/architecture/flow-start.md: 5 participants, 6 steps");
    edit("packages/cli/src/bin.ts", 'case "start":', 'case "begin":');
    expect(run(["check", "--root", repo.root], flowConfig, out)).toBe(1);
    expect(lines).toContain(`${FLOW}: step 1 (user → bin): evidence /case "start":/ matches no line of packages/cli/src/bin.ts`);
  });
});

describe("the committed flows of this repository", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const committed = JSON.parse(readFileSync(join(root, "docs/architecture/facts.json"), "utf8")) as FactGraph;

  it.each(loadConfig(root).config.flows!.map((f) => [f.name, f] as const))("%s holds against the code and the committed facts.json", (_name, flow) => {
    expect(verifyFlow(flow, committed, root).problems).toEqual([]);
  });
});
