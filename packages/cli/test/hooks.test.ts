import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOOK, hookInstalled, hooksDir, installHook, uninstallHook } from "../src/hooks.js";
import { tempDir } from "./helpers.js";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, env: ENV, encoding: "utf8" }).trim();
const lastMessage = (cwd: string) => git(cwd, "log", "-1", "--format=%B");

function repo() {
  const dir = tempDir();
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "f.txt"), "0\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

let n = 0;
function change(dir: string) {
  writeFileSync(path.join(dir, "f.txt"), `${++n}\n`);
  git(dir, "add", ".");
}

describe("slate hooks", () => {
  it("adds the trailer on a slate/<key> branch, once, and nowhere else", async () => {
    const dir = repo();
    expect(await installHook(dir)).toEqual([`installed ${path.join(await hooksDir(dir), HOOK)}`]);
    expect(await hookInstalled(dir)).toBe(true);

    change(dir);
    git(dir, "commit", "-q", "-m", "on main");
    expect(lastMessage(dir)).toBe("on main");

    git(dir, "switch", "-q", "-c", "slate/slt-42-ship-it");
    change(dir);
    git(dir, "commit", "-q", "-m", "feat: ship it", "-m", "Body text.");
    expect(lastMessage(dir)).toBe("feat: ship it\n\nBody text.\n\nslate: SLT-42");

    change(dir);
    git(dir, "commit", "-q", "-m", "fix: already says slt-42 here");
    expect(lastMessage(dir)).toBe("fix: already says slt-42 here");

    change(dir);
    git(dir, "commit", "-q", "-m", "chore: SLT-420 is another item");
    expect(lastMessage(dir)).toBe("chore: SLT-420 is another item\n\nslate: SLT-42");

    // An empty message still aborts the commit.
    change(dir);
    const empty = spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", ""], { cwd: dir, env: ENV, encoding: "utf8" });
    expect(empty.status).not.toBe(0);
    git(dir, "reset", "-q");
  });

  it("leaves merge commits alone", async () => {
    const dir = repo();
    await installHook(dir);
    git(dir, "switch", "-q", "-c", "side");
    writeFileSync(path.join(dir, "side.txt"), "s\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "side");
    git(dir, "switch", "-q", "main");
    git(dir, "switch", "-q", "-c", "slate/SLT-7-merge");
    change(dir);
    git(dir, "commit", "-q", "-m", "work");
    git(dir, "merge", "-q", "--no-ff", "--no-edit", "side");
    expect(lastMessage(dir)).toBe("Merge branch 'side' into slate/SLT-7-merge");
  });

  it("chains an existing hook, is idempotent, and uninstall puts the old hook back", async () => {
    const dir = repo();
    const hooks = await hooksDir(dir);
    const own = path.join(hooks, HOOK);
    writeFileSync(own, '#!/bin/sh\necho "checked by the old hook" >> "$1"\n');
    chmodSync(own, 0o755);
    expect(await installHook(dir)).toEqual([`installed ${own}`, `kept the existing ${HOOK} hook as ${HOOK}.slate-chained; it runs first`]);
    expect(await installHook(dir)).toEqual([`updated ${own}`]);

    git(dir, "switch", "-q", "-c", "slate/SLT-3-chain");
    change(dir);
    git(dir, "commit", "-q", "-m", "feat: chained");
    expect(lastMessage(dir)).toBe("feat: chained\nchecked by the old hook\n\nslate: SLT-3");

    expect(await uninstallHook(dir)).toEqual([`removed slate's hook; restored the previous ${HOOK} hook`]);
    expect(readFileSync(own, "utf8")).toContain("checked by the old hook");
    expect(existsSync(path.join(hooks, `${HOOK}.slate-chained`))).toBe(false);
    expect(await hookInstalled(dir)).toBe(false);
    expect(await uninstallHook(dir)).toEqual([`no slate ${HOOK} hook in ${hooks}`]);
  });

  it("fails clearly outside a repository", async () => {
    await expect(installHook(tempDir())).rejects.toThrow(/not in a git repository/);
  });
});
