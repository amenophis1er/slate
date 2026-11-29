import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check } from "../src/check.js";
import { run } from "../src/cli.js";
import { generate, writeGenerated } from "../src/generate.js";
import { readMeta } from "../src/validate.js";
import type { ViewMeta } from "../src/views.js";
import { fixtureConfig, fixtureRepo } from "./helpers.js";

const FACTS = "docs/architecture/facts.json";
const SYSTEM = "docs/architecture/system.md";
const PACKAGES = "docs/architecture/packages.md";

let repo: ReturnType<typeof fixtureRepo>;
const at = (p: string) => join(repo.root, p);
const regenerate = () => writeGenerated(repo.root, generate(repo.root, fixtureConfig));
const reasons = () => check(repo.root, fixtureConfig).map((p) => `${p.file}: ${p.reason}`);

beforeEach(() => {
  repo = fixtureRepo();
  regenerate();
});
afterEach(() => repo.cleanup());

describe("stale check", () => {
  it("passes right after generation", () => {
    expect(reasons()).toEqual([]);
  });

  it("records the source globs and content hash in each view", () => {
    const meta = readMeta<ViewMeta>(readFileSync(at(SYSTEM), "utf8"))!;
    expect(meta.sources).toMatchObject({ globs: fixtureConfig.views.system.sources, ignore: ["packages/ignored/**"], commit: null, files: 12 });
    expect(meta.sources!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(at(SYSTEM), "utf8")).toContain("> Sources: `packages/*/package.json`");
  });

  it("names every view a changed module makes stale, and the file", () => {
    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    expect(reasons()).toEqual([
      `${FACTS}: stale: sources changed since generation: packages/core/src/store.ts (changed)`,
      `${SYSTEM}: stale: sources changed since generation: packages/core/src/store.ts (changed)`,
      `${PACKAGES}: stale: sources changed since generation: packages/core/src/store.ts (changed)`,
    ]);
  });

  it("only flags the views whose sources changed", () => {
    appendFileSync(at("packages/core/migrations/0001_init.sql"), "\nCREATE TABLE extra (id TEXT);\n");
    expect(reasons()).toEqual([
      `${FACTS}: stale: sources changed since generation: packages/core/migrations/0001_init.sql (changed)`,
      `${SYSTEM}: stale: sources changed since generation: packages/core/migrations/0001_init.sql (changed)`,
    ]);
  });

  it("reports added and removed files", () => {
    writeFileSync(at("packages/cli/src/new.ts"), "export {};\n");
    rmSync(at("packages/cli/src/tools.ts"));
    expect(reasons()).toContain(`${PACKAGES}: stale: sources changed since generation: packages/cli/src/new.ts (added), packages/cli/src/tools.ts (removed)`);
  });

  it("ignores files outside the sources", () => {
    writeFileSync(at("packages/core/README.md"), "notes\n");
    writeFileSync(at("packages/ignored/src/index.ts"), "export const changed = true;\n");
    expect(reasons()).toEqual([]);
  });

  it("catches a view left behind when only facts.json was regenerated", () => {
    appendFileSync(at("packages/server/package.json"), "\n");
    const fresh = generate(repo.root, fixtureConfig);
    writeFileSync(at(FACTS), fresh.files[FACTS]!);
    expect(reasons()).toEqual([
      `${SYSTEM}: stale: sources changed since generation: it was drawn from an older or newer facts.json than the one committed`,
      `${PACKAGES}: stale: sources changed since generation: it was drawn from an older or newer facts.json than the one committed`,
    ]);
  });

  it("treats a view without recorded sources as stale", () => {
    const md = readFileSync(at(PACKAGES), "utf8");
    const meta = readMeta<ViewMeta>(md)!;
    const { sources: _drop, ...rest } = meta;
    writeFileSync(at(PACKAGES), md.replace(JSON.stringify(meta, null, 2), JSON.stringify(rest, null, 2)));
    expect(reasons()).toEqual([`${PACKAGES}: stale: it does not record the sources it was generated from; run \`slate arch generate\``]);
  });

  it("is fixed by regenerating", () => {
    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    expect(reasons().length).toBeGreaterThan(0);
    regenerate();
    expect(reasons()).toEqual([]);
  });
});

describe("the check command", () => {
  const capture = () => {
    const lines: string[] = [];
    return { lines, out: { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
  };

  it("exits 0 when current and 1 when stale, saying which view and why", () => {
    const ok = capture();
    expect(run(["check", "--root", repo.root], fixtureConfig, ok.out)).toBe(0);
    expect(ok.lines).toEqual(["architecture docs are current"]);

    appendFileSync(at("packages/server/src/app.ts"), '\napp.get("/ready", () => "ok");\n');
    const stale = capture();
    expect(run(["check", "--root", repo.root], fixtureConfig, stale.out)).toBe(1);
    expect(stale.lines).toContain(`${SYSTEM}: stale: sources changed since generation: packages/server/src/app.ts (changed)`);
    expect(stale.lines.at(-1)).toBe("architecture docs: 3 problems; run `slate arch generate` to regenerate");

    const gen = capture();
    expect(run(["generate", "--root", repo.root], fixtureConfig, gen.out)).toBe(0);
    expect(run(["check", "--root", repo.root], fixtureConfig, capture().out)).toBe(0);
  });
});

describe("generate --out", () => {
  it("writes the same files to another directory and leaves the repository's alone", () => {
    const out = join(repo.root, "..", `cache-${Date.now()}`);
    const before = readFileSync(at(SYSTEM), "utf8");
    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    const lines: string[] = [];
    const sink = { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) };
    expect(run(["generate", "--out", out, "--root", repo.root], fixtureConfig, sink)).toBe(0);
    expect(readFileSync(at(SYSTEM), "utf8")).toBe(before);
    expect(readFileSync(join(out, "system.md"), "utf8")).toBe(generate(repo.root, fixtureConfig).files[SYSTEM]);
    expect(JSON.parse(readFileSync(join(out, "facts.json"), "utf8")).sources.hash).toMatch(/^[0-9a-f]{64}$/);
    rmSync(out, { recursive: true, force: true });
    expect(run(["check", "--out", out, "--root", repo.root], fixtureConfig, sink)).toBe(2);
  });
});

describe("in a git repository", () => {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo.root, "-c", "user.email=arch@test", "-c", "user.name=arch", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();

  it("records the last commit touching the sources, which unrelated commits do not move", () => {
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "fixture");
    const head = git("rev-parse", "HEAD");
    regenerate();
    const before = readFileSync(at(SYSTEM), "utf8");
    expect(readMeta<ViewMeta>(before)!.sources!.commit).toBe(head);
    expect(JSON.parse(readFileSync(at(FACTS), "utf8")).sources.commit).toBe(head);

    git("add", "-A");
    git("commit", "-q", "-m", "docs");
    regenerate();
    expect(readFileSync(at(SYSTEM), "utf8")).toBe(before);

    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    expect(reasons()).toContain(`${SYSTEM}: stale: sources changed since generation (generated when the sources were at ${head.slice(0, 7)}): packages/core/src/store.ts (changed)`);
  });

  it("does not rewrite the files after the commit that carries them, when only the stamp would change", () => {
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "fixture");
    // A source change and its regenerated docs go in one commit: the docs name the commit before it.
    appendFileSync(at("packages/core/src/store.ts"), "\nexport const more = 1;\n");
    regenerate();
    const before = readFileSync(at(SYSTEM), "utf8");
    const facts = readFileSync(at(FACTS), "utf8");
    git("add", "-A");
    git("commit", "-q", "-m", "change with its docs");
    regenerate();
    expect(readFileSync(at(SYSTEM), "utf8")).toBe(before);
    expect(readFileSync(at(FACTS), "utf8")).toBe(facts);
    expect(reasons()).toEqual([]);
  });
});
