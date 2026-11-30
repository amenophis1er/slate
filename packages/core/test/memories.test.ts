import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkable, claudeMemoryDir, frontmatter } from "../src/index.js";
import { setup, tempDir, write } from "./helpers.js";

let config: string;
let saved: string | undefined;
beforeEach(() => {
  saved = process.env.CLAUDE_CONFIG_DIR;
  config = tempDir();
  process.env.CLAUDE_CONFIG_DIR = config;
});
afterEach(() => {
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = saved;
});

const memory = (fields: string, body: string) => `---\n${fields}\n---\n\n${body}\n`;

describe("Claude Code's memories of a project", () => {
  it("are found under the path's slug, with their frontmatter, newest first", () => {
    expect(claudeMemoryDir("/Users/me/Projects/my.app", { CLAUDE_CONFIG_DIR: "/c" })).toBe("/c/projects/-Users-me-Projects-my-app/memory");
    const { services, project } = setup();
    expect(services.memories.list(project.id)).toMatchObject({ exists: false, index: null, memories: [] });

    const dir = claudeMemoryDir(project.path);
    write(path.join(dir, "MEMORY.md"), "- [Be brief](brief.md) — lead with the result\n");
    write(path.join(dir, "brief.md"), memory('name: brief\ndescription: "Lead with the result"\nmetadata:\n  type: feedback\n  modified: 2026-11-28', "Say the result first."));
    write(path.join(dir, "loose.md"), "No frontmatter at all.\n");
    const got = services.memories.list(project.id);
    expect(got.exists).toBe(true);
    expect(got.index).toContain("Be brief");
    expect(got.memories.map((m) => m.file).sort()).toEqual(["brief.md", "loose.md"]);
    expect(got.memories.find((m) => m.file === "brief.md")).toMatchObject({ name: "brief", description: "Lead with the result", type: "feedback", body: "\nSay the result first.\n", stale: [] });
    expect(got.memories.find((m) => m.file === "loose.md")).toMatchObject({ name: "loose", description: null, type: null, body: "No frontmatter at all.\n" });
  });

  it("flag paths the repository no longer has, and identifiers and flags its sources no longer contain", () => {
    const { services, project } = setup();
    write(path.join(project.path, "src/arch-auto.ts"), "export function createArchAuto() { return parseArgs({ shipped-check: 1 }); }\n");
    write(path.join(project.path, "docs/architecture/facts.json"), JSON.stringify({ sources: { hash: "h", files: { "src/arch-auto.ts": "x" } } }));
    const dir = claudeMemoryDir(project.path);
    const body = [
      "Here: `src/arch-auto.ts:12`, `arch-auto.ts`, `src/gone.ts`, `gone.ts`, `docs/architecture/`.",
      "Code: `createArchAuto()`, `removedThing()`, `parseArgs`, `--shipped-check`, `--old-flag`.",
      "Not checked: `slate restart`, `~/.slate/slate.db`, `ls`, `https://x.dev/a/b`, `owner/repo`, `feature/calendar-backends`, `@scope/...`, `relay/scripts/x.sh`.",
      "```sh\n`inFence()`\n```",
    ].join("\n");
    write(path.join(dir, "m.md"), memory("name: m", body));
    const got = services.memories.list(project.id);
    expect(got.checked).toEqual({ paths: true, identifiers: true });
    expect(got.memories[0]!.stale).toEqual([
      { text: "src/gone.ts", kind: "path" },
      { text: "gone.ts", kind: "path" },
      { text: "removedThing()", kind: "identifier" },
      { text: "--old-flag", kind: "flag" },
    ]);

    // Without a facts.json only paths are checked.
    const other = setup();
    write(path.join(claudeMemoryDir(other.project.path), "m.md"), memory("name: m", body));
    const plain = other.services.memories.list(other.project.id);
    expect(plain.checked.identifiers).toBe(false);
    // (src/ and docs/ are not in that repository at all, so nothing under them can be told apart from another repository's.)
    expect(plain.memories[0]!.stale.map((s) => s.text)).toEqual([]);
    write(path.join(other.project.path, "src/kept.ts"), "");
    expect(other.services.memories.list(other.project.id).memories[0]!.stale.map((s) => s.text)).toEqual(["src/arch-auto.ts:12", "src/gone.ts"]);
  });
});

describe("the reader's pieces", () => {
  it("parse a frontmatter and tell what a backticked span names", () => {
    expect(frontmatter("---\na: 1\nb: 'two'\nm:\n  t: x\n---\nbody")).toEqual({ fields: { a: "1", b: "two", "m.t": "x" }, body: "body" });
    expect(frontmatter("no front")).toEqual({ fields: {}, body: "no front" });
    expect(checkable("packages/ui/src/a.tsx#L4")).toEqual({ kind: "path", value: "packages/ui/src/a.tsx" });
    expect(checkable("./x/y/")).toEqual({ kind: "path", value: "x/y" });
    expect(checkable("--require")).toEqual({ kind: "flag", value: "require" });
    expect(checkable("arch_auto")).toEqual({ kind: "identifier", value: "arch_auto" });
    expect(checkable("main")).toBeNull();
    expect(checkable("pnpm -r build")).toBeNull();
  });
});
