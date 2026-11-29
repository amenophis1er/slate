import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOOK, REQUIRE_KEY, SHIPPED_CHECK_KEY, checkMessage, hookInstalled, hookPolicy, hooksDir, installHook, messageText, uninstallHook } from "../src/hooks.js";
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

  it("reads the message as git keeps it: comment lines by core.commentChar, nothing below the scissors", async () => {
    const dir = repo();
    await installHook(dir);
    git(dir, "switch", "-q", "-c", "slate/SLT-5-verbose");
    // commit -v: the diff below the scissors names the key, and is not the message.
    writeFileSync(path.join(dir, "f.txt"), "slt-5\n");
    git(dir, "add", ".");
    const editor = path.join(tempDir(), "editor");
    writeFileSync(editor, '#!/bin/sh\n{ printf "feat: verbose\\n"; cat "$1"; } > "$1.new" && mv "$1.new" "$1"\n');
    chmodSync(editor, 0o755);
    execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-v"], { cwd: dir, env: { ...ENV, GIT_EDITOR: editor }, encoding: "utf8" });
    expect(lastMessage(dir)).toBe("feat: verbose\n\nslate: SLT-5");

    // With another comment character, a "#" line is text and names the key; a ";" line does not.
    git(dir, "config", "core.commentChar", ";");
    change(dir);
    git(dir, "commit", "-q", "--cleanup=strip", "-m", "feat: semicolons", "-m", "; SLT-5 in a comment");
    expect(lastMessage(dir)).toBe("feat: semicolons\n\nslate: SLT-5");
    change(dir);
    git(dir, "commit", "-q", "-m", "feat: hashes", "-m", "# see SLT-5");
    expect(lastMessage(dir)).toBe("feat: hashes\n\n# see SLT-5");

    // The limit (SPEC): git keeps the comment lines of a -m message, but the hook cannot tell, so a
    // message whose every line starts with the comment character reads as empty and is left alone.
    git(dir, "config", "--unset", "core.commentChar");
    change(dir);
    git(dir, "commit", "-q", "-m", "#123 tidy");
    expect(lastMessage(dir)).toBe("#123 tidy");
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

  it("keeps the repository's policies in its git config: on at install, off at uninstall", async () => {
    const dir = repo();
    await installHook(dir);
    expect(await hookPolicy(dir)).toEqual({ require: false, shippedCheck: false });
    expect(await installHook(dir, undefined, { require: true })).toEqual([
      `updated ${path.join(await hooksDir(dir), HOOK)}`,
      `commits must name an item, or say \`slate: none\` (${REQUIRE_KEY})`,
    ]);
    expect((await installHook(dir, undefined, { shippedCheck: true })).at(-1)).toContain(SHIPPED_CHECK_KEY);
    // A plain install leaves them as they were.
    await installHook(dir);
    expect(await hookPolicy(dir)).toEqual({ require: true, shippedCheck: true });
    await uninstallHook(dir);
    expect(await hookPolicy(dir)).toEqual({ require: false, shippedCheck: false });
  });

  it("with slate.requireItem, runs slate hooks check on the finished message and refuses what it refuses", async () => {
    const dir = repo();
    await installHook(dir, undefined, { require: true });
    // A stand-in slate: refuses a message without "ok", and records what it was asked.
    const bin = tempDir();
    const asked = path.join(bin, "asked");
    writeFileSync(path.join(bin, "slate"), `#!/bin/sh\necho "$SLATE_NO_START $1 $2" >> "${asked}"\ncat "$3" >> "${asked}"\ngrep -q ok "$3" || { echo "slate: this commit names no item" >&2; exit 4; }\n`);
    chmodSync(path.join(bin, "slate"), 0o755);
    const env = { ...ENV, PATH: `${bin}:${process.env.PATH}` };
    const commit = (...args: string[]) => spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", ...args], { cwd: dir, env, encoding: "utf8" });

    change(dir);
    const refused = commit("-m", "no item here");
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("slate: this commit names no item");
    expect(lastMessage(dir)).toBe("init");

    expect(commit("-m", "ok: named").status).toBe(0);
    expect(lastMessage(dir)).toBe("ok: named");

    // On an item branch the trailer is added first, so the check reads it.
    git(dir, "switch", "-q", "-c", "slate/SLT-9-thing");
    change(dir);
    expect(commit("-m", "ok: on the branch").status).toBe(0);
    expect(readFileSync(asked, "utf8")).toContain("1 hooks check\nok: on the branch\n\nslate: SLT-9\n");

    // Merges are not checked; without slate on PATH the commit goes through with a note.
    git(dir, "switch", "-q", "-c", "side", "main");
    writeFileSync(path.join(dir, "side.txt"), "s\n");
    git(dir, "add", ".");
    expect(commit("-m", "ok: side").status).toBe(0);
    git(dir, "switch", "-q", "slate/SLT-9-thing");
    expect(spawnSync("git", ["-c", "commit.gpgsign=false", "merge", "-q", "--no-ff", "--no-edit", "side"], { cwd: dir, env, encoding: "utf8" }).status).toBe(0);
    change(dir);
    // A PATH of links to git and the tools the hook runs, and nothing else, so no slate is on it.
    const only = tempDir();
    for (const tool of ["git", "awk", "dirname", "grep", "sed", "tr"]) symlinkSync(execFileSync("which", [tool], { encoding: "utf8" }).trim(), path.join(only, tool));
    const noSlate = spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "nothing named"], { cwd: dir, env: { ...ENV, PATH: only }, encoding: "utf8" });
    expect(noSlate.status).toBe(0);
    expect(noSlate.stderr).toContain("not on PATH");

    // Only exit 4 refuses: a slate that fails otherwise (an older one with no `hooks check`, or one that crashes) lets the commit through.
    writeFileSync(path.join(bin, "slate"), "#!/bin/sh\necho 'slate: usage' >&2\nexit 2\n");
    change(dir);
    expect(commit("-m", "an older slate").status).toBe(0);
    writeFileSync(path.join(bin, "slate"), "#!/bin/sh\necho 'error: bad port' >&2\nexit 1\n");
    change(dir);
    expect(commit("-m", "a broken slate").status).toBe(0);

    // Policy off: the hook asks nothing.
    git(dir, "config", "--unset", REQUIRE_KEY);
    change(dir);
    expect(spawnSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "free again"], { cwd: dir, env, encoding: "utf8" }).status).toBe(0);
  });
});

describe("slate hooks check", () => {
  // `known` are items of the cwd's project, `other` of another one; `here` is the cwd's project.
  const up = (known: string[], other: string[] = [], here: string | null = "app") => ({
    health: async () => true,
    project: async () => here,
    projectOf: async (key: string) => (known.includes(key) ? "app" : other.includes(key) ? "lib" : null),
  });
  const fail = () => Promise.reject(new Error("no server"));
  const down = { health: async () => false, project: fail, projectOf: fail };

  it("passes a message that names an item that exists, says none, or follows another commit", async () => {
    expect(await checkMessage("feat: x\n\nslate: SLT-42\n", up(["SLT-42"]))).toEqual({ ok: true, lines: [] });
    expect(await checkMessage("fix slt-42 in UTF-8", up(["SLT-42"]))).toEqual({ ok: true, lines: [] });
    expect(await checkMessage("wip\n\nslate: SLT-42 (part)", up(["SLT-42"]))).toEqual({ ok: true, lines: [] });
    expect(await checkMessage("release: 1.2.0\n\nslate: none", up([]))).toEqual({ ok: true, lines: [] });
    for (const derived of ["fixup! feat: x", "squash! feat: x", "amend! feat: x", 'Revert "feat: x"\n\nThis reverts commit abc.', 'Reapply "feat: x"']) {
      expect(await checkMessage(derived, up([]))).toEqual({ ok: true, lines: [] });
    }
    expect(await checkMessage("\n# only comments\n", up([]))).toEqual({ ok: true, lines: [] });
  });

  it("refuses a message that names no item, or only ones that do not exist", async () => {
    const none = await checkMessage("chore: tidy\n# slate: SLT-42 in a comment\n", up(["SLT-42"]));
    expect(none.ok).toBe(false);
    expect(none.lines[0]).toMatch(/^slate: this commit names no item; add a line "slate: <KEY>"/);
    const unknown = await checkMessage("fix: SLT-999 in UTF-8", up(["SLT-42"]));
    expect(unknown.ok).toBe(false);
    expect(unknown.lines[0]).toMatch(/^slate: no item is named SLT-999 or UTF-8; /);
    // What `git commit -v` shows below the scissors is not the message.
    const verbose = "chore: tidy\n# ------------------------ >8 ------------------------\ndiff --git a/SLT-42 b/SLT-42\n";
    expect(messageText(verbose)).toBe("chore: tidy\n");
    expect((await checkMessage(verbose, up(["SLT-42"]))).ok).toBe(false);
  });

  it("accepts only the cwd's project's items, or any project's when the cwd is in none", async () => {
    const other = await checkMessage("fix: LIB-3", up(["SLT-42"], ["LIB-3"]));
    expect(other.ok).toBe(false);
    expect(other.lines[0]).toMatch(/^slate: LIB-3 is an item of another project; add a line "slate: <KEY>"/);
    expect(await checkMessage("fix: LIB-3 for SLT-42", up(["SLT-42"], ["LIB-3"]))).toEqual({ ok: true, lines: [] });
    expect(await checkMessage("fix: LIB-3", up([], ["LIB-3"], null))).toEqual({ ok: true, lines: [] });
  });

  it("reads comment lines and the scissors line by core.commentChar", async () => {
    const raw = "chore: tidy\n# SLT-42 is not a comment here\n; slate: SLT-7\n; ------------------------ >8 ------------------------\ndiff SLT-9\n";
    expect(messageText(raw, ";")).toBe("chore: tidy\n# SLT-42 is not a comment here\n");
    expect(await checkMessage(raw, up(["SLT-7", "SLT-9"]), ";")).toMatchObject({ ok: false });
    expect(await checkMessage(raw, up(["SLT-42"]), ";")).toEqual({ ok: true, lines: [] });
    expect(messageText("x\n// y\n", "//")).toBe("x\n");
  });

  it("does not block a commit when no server runs or it fails, as long as the message names something", async () => {
    expect(await checkMessage("fix: SLT-999", down)).toEqual({ ok: true, lines: ["slate: no server running, so SLT-999 was not looked up"] });
    expect(await checkMessage("fix: SLT-999", { ...down, health: async () => true })).toEqual({ ok: true, lines: ["slate: SLT-999 was not looked up: no server"] });
    expect((await checkMessage("fix: nothing named", down)).ok).toBe(false);
  });
});
