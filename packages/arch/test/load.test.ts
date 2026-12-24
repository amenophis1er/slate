import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { CONFIG_FILE, DEFAULT_COMMANDS } from "../src/config.js";
import { extractFacts } from "../src/extract.js";
import { DEFAULT_IGNORE, DEFAULT_SURFACES, deriveConfig, detectWorkspaces, loadConfig, mergeConfig, pnpmWorkspaceGlobs, trimGlob } from "../src/load.js";
import { loadTypeScript } from "../src/ts.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A temp repository from a map of path → content (objects are written as JSON). */
function repo(files: Record<string, string | object>): string {
  const root = mkdtempSync(join(tmpdir(), "slate-arch-load-"));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`);
  }
  return root;
}

const capture = () => {
  const lines: string[] = [];
  return { lines, out: { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
};

describe("pnpmWorkspaceGlobs", () => {
  it("reads the packages list in block style, with quotes, comments and negations", () => {
    const yaml = "# workspace\npackages:\n  - 'apps/*'\n  - \"packages/**\"  # all of them\n\n  - '!packages/legacy'\nallowBuilds:\n  esbuild: false\n";
    expect(pnpmWorkspaceGlobs(yaml)).toEqual(["apps/*", "packages/**", "!packages/legacy"]);
  });

  it("reads flow style, and says when there is no packages key", () => {
    expect(pnpmWorkspaceGlobs("packages: [apps/*, 'libs/*']\n")).toEqual(["apps/*", "libs/*"]);
    expect(pnpmWorkspaceGlobs("catalog:\n  react: ^19\n")).toBeUndefined();
  });

  it("reads items that are not indented and flow lists over several lines", () => {
    expect(pnpmWorkspaceGlobs('packages:\n- "packages/*"\n- apps/*\nonlyBuiltDependencies:\n  - esbuild\n')).toEqual(["packages/*", "apps/*"]);
    expect(pnpmWorkspaceGlobs('packages: [\n  "packages/*",  # libs\n  apps/*,\n]\n')).toEqual(["packages/*", "apps/*"]);
  });
});

describe("trimGlob", () => {
  it("keeps globs relative and names the root `.`", () => {
    expect(["./", "./.", ".", "", "./packages/*/", "apps//"].map(trimGlob)).toEqual([".", ".", ".", ".", "packages/*", "apps"]);
  });
});

describe("detectWorkspaces", () => {
  it("prefers pnpm-workspace.yaml, turning negations into ignore globs", () => {
    const root = repo({ "pnpm-workspace.yaml": "packages:\n  - packages/*/\n  - '!packages/old'\n", "package.json": { workspaces: ["nope/*"] } });
    expect(detectWorkspaces(root)).toEqual({ globs: ["packages/*"], ignore: ["packages/old/**"], from: "pnpm-workspace.yaml" });
  });

  it("falls back to package.json workspaces, as an array or as { packages }", () => {
    expect(detectWorkspaces(repo({ "package.json": { workspaces: ["./libs/*"] } }))).toEqual({ globs: ["libs/*"], ignore: [], from: "package.json" });
    expect(detectWorkspaces(repo({ "package.json": { workspaces: { packages: ["apps/*"] } } })).globs).toEqual(["apps/*"]);
  });

  it("treats a repository without workspaces as one package", () => {
    expect(detectWorkspaces(repo({ "package.json": { name: "solo" } }))).toEqual({ globs: ["."], ignore: [], from: "single package" });
  });
});

describe("deriveConfig", () => {
  it("covers a pnpm monorepo: each package's src, the extensions present, migrations, and the bin as the CLI user", () => {
    const root = repo({
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "packages/app/package.json": { name: "@x/app", bin: { app: "./dist/main.js" }, dependencies: { "@x/db": "workspace:*" } },
      "packages/app/src/main.ts": 'import { open } from "@x/db";\nopen();\n',
      "packages/app/src/view.tsx": "export const View = () => null;\n",
      "packages/app/test/main.test.ts": "export {};\n",
      "packages/db/package.json": { name: "@x/db" },
      "packages/db/index.js": 'import { DatabaseSync } from "node:sqlite";\nexport const open = () => new DatabaseSync(":memory:");\n',
      "packages/db/migrations/0001.sql": "CREATE TABLE things (id TEXT);\n",
    });
    const config = deriveConfig(root);
    expect(config).toMatchObject({
      packages: ["packages/*"],
      // app has a src/ and db does not, so each package gets its own globs
      modules: ["packages/app/src/**/*.ts", "packages/app/src/**/*.tsx", "packages/db/**/*.js"],
      migrations: ["packages/*/migrations/*.sql"],
      extraSources: ["tsconfig.json", "packages/*/tsconfig.json"],
      ignore: DEFAULT_IGNORE,
      entries: { routes: [] },
      outDir: "docs/architecture",
      commands: DEFAULT_COMMANDS,
    });
    expect(config.surfaces[0]).toEqual({
      id: "cli-user",
      label: "CLI user",
      direction: "in",
      file: { path: "packages/app/package.json", pattern: '"app":\\s*"\\./dist/main\\.js"', module: "packages/app/src/main.ts" },
    });
    expect(config.surfaces.slice(1)).toEqual(DEFAULT_SURFACES);
    expect(config.views.system.sources).toEqual(["packages/*/package.json", ...config.modules, ...config.migrations]);
    expect(config.views.packages.sources).toEqual(["packages/*/package.json", ...config.modules]);
    const facts = extractFacts(root, config);
    expect(facts.edges).toContainEqual(expect.objectContaining({ from: "module:packages/db/index.js", to: "surface:sqlite", kind: "uses" }));
  });

  it("uses one glob for a workspace glob whose packages all have a src/, and a bin built from the package root", () => {
    const root = repo({
      "package.json": { workspaces: ["./", "libs/*"] },
      "libs/a/package.json": { name: "a", bin: { a: "./dist/cli.js" } },
      "libs/a/src/x.ts": "export {};\n",
      "libs/b/package.json": { name: "b" },
      "libs/b/src/y.ts": "export {};\n",
      "cli.ts": "export {};\n",
    });
    const config = deriveConfig(root);
    // `./` is the root package, not an absolute glob
    expect(config.packages).toEqual([".", "libs/*"]);
    expect(config.modules).toEqual(["**/*.ts", "libs/*/src/**/*.ts"]);
    expect(config.surfaces[0]!.id).toBe("mcp-client"); // a's bin has no source to point at
    const root2 = repo({ "package.json": { name: "flat", bin: "./dist/cli.js" }, "cli.ts": "export {};\n" });
    expect(deriveConfig(root2).surfaces[0]).toMatchObject({ id: "cli-user", file: { module: "cli.ts" } });
  });

  it("names the manifest that is not JSON", () => {
    const root = repo({ "pnpm-workspace.yaml": "packages:\n- packages/*\n", "packages/a/package.json": "{ nope", "packages/a/src/x.ts": "export {};\n" });
    expect(() => deriveConfig(root)).toThrow("packages/a/package.json: not JSON");
  });

  it("uses the whole package when there is no src/, and finds the root package's modules", () => {
    const root = repo({
      "package.json": { name: "solo", bin: "./bin/solo.mjs" },
      "bin/solo.mjs": 'import { run } from "../lib/run.js";\nrun();\n',
      "lib/run.js": "export const run = () => 1;\n",
      "node_modules/dep/index.js": "module.exports = 1;\n",
      "dist/out.js": "export {};\n",
    });
    const config = deriveConfig(root);
    expect(config.packages).toEqual(["."]);
    expect(config.modules).toEqual(["**/*.js", "**/*.mjs"]);
    expect(config.migrations).toEqual([]);
    expect(config.surfaces[0]).toMatchObject({ id: "cli-user", file: { path: "package.json", module: "bin/solo.mjs" } });
    const facts = extractFacts(root, config);
    expect(facts.nodes.filter((n) => n.kind === "module").map((n) => n.id)).toEqual(["module:bin/solo.mjs", "module:lib/run.js"]);
    expect(facts.nodes.find((n) => n.kind === "package")).toMatchObject({ id: "package:solo", attrs: { dir: "." } });
    expect(facts.edges.find((e) => e.kind === "contains" && e.to === "module:lib/run.js")?.from).toBe("package:solo");
    expect(facts.edges.some((e) => e.kind === "imports" && e.from === "module:bin/solo.mjs" && e.to === "module:lib/run.js")).toBe(true);
    expect(facts.sources.globs[0]).toBe("package.json");
  });
});

describe("the config file", () => {
  it("lays its keys over the derived config; entries and each view merge key by key", () => {
    const root = repo({
      "package.json": { name: "solo" },
      "src/a.ts": "export {};\n",
      [CONFIG_FILE]: {
        $schema: "ignored",
        ignore: ["src/gen/**"],
        entries: { mcpTools: { file: "src/a.ts", callee: "tool" } },
        views: { system: { maxNodes: 9, intro: "Ours." }, packages: { maxNodes: 7 } },
        commands: { generate: "npm run arch" },
      },
    });
    const { config, file } = loadConfig(root);
    expect(file).toBe(CONFIG_FILE);
    expect("$schema" in config).toBe(false);
    expect(config.ignore).toEqual(["src/gen/**"]);
    expect(config.modules).toEqual(["src/**/*.ts"]);
    expect(config.extraSources).toEqual(["tsconfig.json", CONFIG_FILE]);
    expect(config.entries).toEqual({ routes: [], mcpTools: { file: "src/a.ts", callee: "tool" } });
    expect(config.views.system).toEqual({ sources: ["package.json", "src/**/*.ts"], maxNodes: 9, intro: "Ours." });
    expect(config.views.packages).toEqual({ sources: ["package.json", "src/**/*.ts"], maxNodes: 7 });
    expect(config.commands).toEqual({ ...DEFAULT_COMMANDS, generate: "npm run arch" });
  });

  it("derives the rest from its packages and ignore, and never walks node_modules", () => {
    const root = repo({
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      "apps/web/package.json": { name: "web" },
      "apps/web/src/main.ts": "export {};\n",
      "apps/web/src/main.test.ts": "export {};\n",
      "apps/web/node_modules/dep/index.ts": "export {};\n",
      [CONFIG_FILE]: { packages: ["apps/*"], ignore: ["apps/legacy/**"] },
    });
    const { config } = loadConfig(root);
    expect(config.modules).toEqual(["apps/*/src/**/*.ts"]);
    expect(config.views.packages.sources).toEqual(["apps/*/package.json", "apps/*/src/**/*.ts"]);
    // ignore replaced the defaults, so the test file is a module now; node_modules is still not
    expect(extractFacts(root, config).nodes.filter((n) => n.kind === "module").map((n) => n.id)).toEqual([
      "module:apps/web/src/main.test.ts",
      "module:apps/web/src/main.ts",
    ]);
  });

  it("is a source of facts.json: editing it makes check fail until generate runs", () => {
    const root = repo({ "package.json": { name: "solo" }, "src/a.ts": "export {};\n", [CONFIG_FILE]: { outDir: "docs/arch" } });
    expect(run(["generate", "--root", root], undefined, capture().out)).toBe(0);
    expect(run(["check", "--root", root], undefined, capture().out)).toBe(0);
    writeFileSync(join(root, CONFIG_FILE), JSON.stringify({ outDir: "docs/arch", views: { system: { intro: "New." } } }));
    const c = capture();
    expect(run(["check", "--root", root], undefined, c.out)).toBe(1);
    expect(c.lines[0]).toBe(`docs/arch/facts.json: stale: sources changed since generation: ${CONFIG_FILE} (changed)`);
    expect(run(["generate", "--root", root], undefined, capture().out)).toBe(0);
    expect(readFileSync(join(root, "docs/arch/system.md"), "utf8")).toContain("\nNew.\n");
  });

  it("is optional", () => {
    const root = repo({ "package.json": { name: "solo" }, "src/a.ts": "export {};\n" });
    expect(loadConfig(root)).toEqual({ config: deriveConfig(root), file: null });
  });

  it("rejects unknown keys, bad globs and bad JSON", () => {
    const derived = deriveConfig(repo({ "package.json": { name: "solo" } }));
    expect(() => mergeConfig(derived, { module: ["src/**"] })).toThrow(`${CONFIG_FILE}: unknown key module (known: packages, modules,`);
    expect(() => mergeConfig(derived, { ignore: "dist/**" })).toThrow(`${CONFIG_FILE}: ignore must be an array of globs`);
    expect(() => mergeConfig(derived, { entries: [] })).toThrow(`${CONFIG_FILE}: entries must be an object`);
    expect(() => mergeConfig(derived, { surfaces: {} })).toThrow(`${CONFIG_FILE}: surfaces must be an array`);
    expect(() => mergeConfig(derived, { outDir: 1 })).toThrow(`${CONFIG_FILE}: outDir must be a string`);
    const root = repo({ "package.json": { name: "solo" }, [CONFIG_FILE]: "{ nope" });
    expect(() => loadConfig(root)).toThrow(`${CONFIG_FILE}: not JSON`);
    const c = capture();
    expect(run(["check", "--root", root], undefined, c.out)).toBe(1);
    expect(c.lines[0]).toMatch(/^\.slate\/arch\.json: not JSON/);
  });

  it("is this repository's config: it loads, and its flows are the committed ones", () => {
    const root = fileURLToPath(new URL("../../..", import.meta.url));
    const { config, file } = loadConfig(root);
    expect(file).toBe(CONFIG_FILE);
    expect(config.ignore).toEqual(["packages/arch/**"]);
    expect(config.commands?.generate).toBe("pnpm --filter @slate/arch arch");
    expect(config.flows?.map((f) => f.name)).toEqual(["flow-move-item"]);
    expect(readFileSync(join(root, "docs/architecture/flow-move-item.md"), "utf8")).toContain(`the flow spec in \`${CONFIG_FILE}\``);
  });
});

describe("the commands without a config", () => {
  it("generate derives the config, says so, and check then passes", () => {
    const root = repo({ "package.json": { name: "solo" }, "src/a.ts": 'import { b } from "./b.js";\nb();\n', "src/b.ts": "export const b = () => 1;\n" });
    const gen = capture();
    expect(run(["generate", "--root", root], undefined, gen.out)).toBe(0);
    expect(gen.lines[0]).toBe(`no ${CONFIG_FILE}; using the config derived from the layout: packages ., modules src/**/*.ts`);
    expect(readFileSync(join(root, "docs/architecture/system.md"), "utf8")).toContain("> Generated by `slate arch generate` from [facts.json](facts.json)");
    const ok = capture();
    expect(run(["check", "--root", root], undefined, ok.out)).toBe(0);
    expect(ok.lines).toEqual(["architecture docs are current"]);
  });

  it("rejects unknown commands, extra arguments and a missing root", () => {
    const c = capture();
    expect(run(["draw"], undefined, c.out)).toBe(2);
    expect(run(["check", "extra"], undefined, c.out)).toBe(2);
    expect(run(["generate", "--write"], undefined, c.out)).toBe(2);
    expect(run(["check", "--root", "/no/such/dir"], undefined, c.out)).toBe(2);
    expect(c.lines).toEqual([
      "unknown command: draw (expected generate, check or verify)",
      "usage: arch [generate [--out <dir>]|check|verify [file] [--write]] [--root <dir>]",
      "usage: arch [generate [--out <dir>]|check|verify [file] [--write]] [--root <dir>]",
      "no such directory: /no/such/dir",
    ]);
  });
});

describe("loadTypeScript", () => {
  const manifest = (version: string) => ({ name: "typescript", version, exports: { "./package.json": "./package.json" } });

  it("uses slate's own, whatever the repository has", () => {
    // 7.1 has the API elsewhere, and another one
    for (const version of ["5.9.3", "7.1.2"]) {
      const root = repo({ "package.json": { name: "own" }, "node_modules/typescript/package.json": manifest(version) });
      const ts = loadTypeScript(root);
      expect(ts.from).toBe(createRequire(import.meta.url).resolve("typescript/package.json"));
      expect(typeof ts.API).toBe("function");
    }
  });

  it("uses the repository's when slate's is missing, and says what is wrong with each", () => {
    const none = createRequire(join(realpathSync(repo({ "package.json": { name: "none" } })), "package.json"));
    const root = realpathSync(repo({ "package.json": { name: "own" } }));
    // a copy of slate's TypeScript (JavaScript only: loading it does not start the native compiler)
    const slates = dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
    cpSync(slates, join(root, "node_modules/typescript"), { recursive: true });
    expect(loadTypeScript(root, none).from).toBe(join(root, "node_modules/typescript/package.json"));
    const later = repo({ "package.json": { name: "later" }, "node_modules/typescript/package.json": manifest("7.1.2") });
    expect(() => loadTypeScript(later, none)).toThrow(/slate's install: not installed; .*version 7\.1\.2, which has another compiler API/);
  });
});
