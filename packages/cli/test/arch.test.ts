// `slate arch`: argument parsing, the wiring to @slate/arch, and the real bin on a small repository.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cliArchRunner } from "@slate/server";
import { describe, expect, it } from "vitest";
import { archCommand, archRoot } from "../src/arch.js";
import { UsageError, parseCommand } from "../src/args.js";
import { tempDir } from "./helpers.js";

const cli = fileURLToPath(new URL("..", import.meta.url));
const tsx = path.resolve(cli, "../../node_modules/.bin/tsx");

/** A one-package TypeScript repository without a config file. */
function smallRepo(): string {
  const root = tempDir();
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), '{ "name": "small", "type": "module" }\n');
  writeFileSync(path.join(root, "src/index.ts"), 'import { store } from "./store.js";\nstore();\n');
  writeFileSync(path.join(root, "src/store.ts"), 'import { DatabaseSync } from "node:sqlite";\nexport const store = () => new DatabaseSync(":memory:");\n');
  return root;
}

const capture = () => {
  const lines: string[] = [];
  return { lines, out: { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
};

describe("parseCommand arch", () => {
  it("defaults to check and takes --root; only verify takes a file and --write", () => {
    expect(parseCommand(["arch"])).toEqual({ name: "arch", action: "check", write: false });
    expect(parseCommand(["arch", "generate", "--root", "/r"])).toEqual({ name: "arch", action: "generate", root: "/r", write: false });
    expect(parseCommand(["arch", "--root", "/r"])).toEqual({ name: "arch", action: "check", root: "/r", write: false });
    expect(parseCommand(["arch", "verify"])).toEqual({ name: "arch", action: "verify", write: false });
    expect(parseCommand(["arch", "verify", "draft.json", "--write"])).toEqual({ name: "arch", action: "verify", file: "draft.json", write: true });
    expect(() => parseCommand(["arch", "check", "x.json"])).toThrow(/usage: slate arch/);
    expect(() => parseCommand(["arch", "draw"])).toThrow(UsageError);
    expect(() => parseCommand(["arch", "generate", "--write"])).toThrow(/--write is for slate arch verify/);
    expect(() => parseCommand(["arch", "--port", "1"])).toThrow(/Unknown option '--port'/);
  });
});

describe("archCommand", () => {
  it("works on the git work tree around the directory, or the directory outside git", () => {
    const root = smallRepo();
    expect(archRoot(root)).toBe(root);
    expect(archRoot(root, "/elsewhere")).toBe("/elsewhere");
    execFileSync("git", ["init", "-q"], { cwd: root });
    mkdirSync(path.join(root, "src/deep"));
    expect(archRoot(path.join(root, "src/deep"))).toBe(root);
    // a JavaScript workspace in a subdirectory of the repository is its own root
    mkdirSync(path.join(root, "frontend/packages/a"), { recursive: true });
    writeFileSync(path.join(root, "frontend/pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    expect(archRoot(path.join(root, "frontend/packages/a"))).toBe(path.join(root, "frontend"));
    mkdirSync(path.join(root, "tools/.slate"), { recursive: true });
    writeFileSync(path.join(root, "tools/.slate/arch.json"), "{}\n");
    expect(archRoot(path.join(root, "tools"))).toBe(path.join(root, "tools"));
  });

  it("generates with the derived config, then checks, from a subdirectory", () => {
    const root = smallRepo();
    execFileSync("git", ["init", "-q"], { cwd: root });
    const stale = capture();
    expect(archCommand({ action: "check", write: false }, path.join(root, "src"), stale.out)).toBe(1);
    expect(stale.lines).toEqual(["docs/architecture/facts.json: missing; run `slate arch generate`", "architecture docs: 1 problem; run `slate arch generate` to regenerate"]);

    const gen = capture();
    expect(archCommand({ action: "generate", write: false }, path.join(root, "src"), gen.out)).toBe(0);
    expect(gen.lines[0]).toBe("no .slate/arch.json; using the config derived from the layout: packages ., modules src/**/*.ts");
    const facts = JSON.parse(readFileSync(path.join(root, "docs/architecture/facts.json"), "utf8")) as { edges: { from: string; to: string; kind: string }[] };
    expect(facts.edges).toContainEqual(expect.objectContaining({ from: "module:src/store.ts", to: "surface:sqlite", kind: "uses" }));

    const ok = capture();
    expect(archCommand({ action: "check", write: false }, root, ok.out)).toBe(0);
    expect(ok.lines).toEqual(["architecture docs are current"]);
  });

  it("passes the components file and --write through to verify", () => {
    const root = smallRepo();
    archCommand({ action: "generate", write: false }, root, capture().out);
    const draft = path.join(root, "draft.json");
    const doc = {
      schema: 1,
      components: [
        { id: "entry", label: "Entry", package: "small", purpose: "Starts it", files: ["src/index.ts"] },
        { id: "store", label: "Store", package: "small", purpose: "Opens the database", files: ["src/store.ts"] },
      ],
      edges: [
        { from: "entry", to: "store", label: "opens", evidence: ["src/index.ts:1"] },
        { from: "store", to: "entry", label: "made up", evidence: [] },
      ],
    };
    writeFileSync(draft, JSON.stringify(doc));
    const c = capture();
    expect(archCommand({ action: "verify", file: draft, write: true, root }, root, c.out)).toBe(0);
    expect(c.lines).toEqual([
      "dropped: store -> entry: no fact edge from store to entry in facts.json",
      "wrote docs/architecture/components.json and docs/architecture/components.md: 2 components, 1 of 2 edges supported by facts.json",
    ]);
    expect(archCommand({ action: "check", write: false, root }, root, capture().out)).toBe(0);
  });
});

describe("slate arch (the bin)", () => {
  it("exits with the command's code and prints its lines", async () => {
    const root = smallRepo();
    const bin = (...args: string[]) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
        execFile(tsx, ["--conditions=@slate/source", path.join(cli, "src/bin.ts"), ...args], { cwd: root, encoding: "utf8" }, (err, stdout, stderr) =>
          resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr }),
        ),
      );
    expect(await bin("arch", "check", "--root", root)).toMatchObject({ code: 1, stderr: expect.stringContaining("facts.json: missing") });
    expect(await bin("arch", "generate", "--root", root)).toMatchObject({ code: 0, stdout: expect.stringContaining("wrote docs/architecture/system.md") });
    expect(await bin("arch", "check")).toEqual({ code: 0, stdout: "architecture docs are current\n", stderr: "" });
    expect(await bin("arch", "nope")).toMatchObject({ code: 2, stderr: expect.stringContaining("usage: slate arch") });
  }, 60_000);
});

describe("the server's arch runner on the real bin", () => {
  it("generates in a child process, leaves components.json alone, and rewrites nothing when nothing changed", async () => {
    const root = smallRepo();
    execFileSync("git", ["init", "-q"], { cwd: root });
    const run = cliArchRunner([tsx, "--conditions=@slate/source", path.join(cli, "src/bin.ts"), "arch"]);
    expect(await run(root)).toEqual({ state: "generated", reason: null });
    const system = path.join(root, "docs/architecture/system.md");
    const components = path.join(root, "docs/architecture/components.json");
    writeFileSync(components, "not json, and not slate's to touch\n");
    const before = statSync(system).mtimeMs;
    // check reports the broken components.json, which stays as it is
    expect(await run(root)).toMatchObject({ state: "generated", reason: expect.stringContaining("components.json") });
    expect(readFileSync(components, "utf8")).toBe("not json, and not slate's to touch\n");
    expect(statSync(system).mtimeMs).toBe(before);
  }, 60_000);
});
