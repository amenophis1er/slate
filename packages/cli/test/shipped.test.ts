import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { addItem, wsAdd, wsScan } from "../src/client.js";
import { api } from "../src/http.js";
import { SHIPPED_PENDING, shipped } from "../src/shipped.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

let n = 0;
function commit(dir: string, message: string): string {
  writeFileSync(path.join(dir, "f.txt"), `${++n}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}

async function setup() {
  const home = tempDir();
  const port = await freePort();
  const server = await start({ home, port, version: "test" });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  const root = tempDir();
  const app = path.join(root, "app");
  mkdirSync(app);
  git(app, "init", "-q", "-b", "main");
  commit(app, "init");
  await wsAdd(port, "mine", root);
  await wsScan(port, "mine", true);
  const add = async (title: string, status?: string) => /^added (\S+) /.exec((await addItem(port, app, { title, ...(status ? { status } : {}), blockedBy: [] }))[0]!)![1]!;
  const status = async (key: string) => (await api<{ status: string }>(port, "GET", `/items/${key}`)).status;
  const refs = async (key: string) => (await api<{ refs: { type: string; target: string }[] }>(port, "GET", `/items/${key}`)).refs.filter((r) => r.type === "commit").map((r) => r.target);
  return { port, app, add, status, refs };
}

const opts = { check: false, dryRun: false };

describe("slate shipped", () => {
  it("moves the items the commits since the tag before name to done, each with its newest commit", { timeout: 60_000 }, async () => {
    const { port, app, add, status, refs } = await setup();
    const old = await add("Shipped before", "to_test");
    const snooze = await add("Snooze", "to_test");
    const long = await add("A long one", "in_motion");
    const both = await add("Part, then the rest");
    const finished = await add("Finished by hand", "done");
    const quiet = await add("Never named");

    commit(app, `feat: before\n\nslate: ${old}`);
    git(app, "tag", "v1");
    commit(app, `feat: snooze\n\nslate: ${snooze}`);
    const newest = commit(app, `fix: snooze again, and ${finished.toLowerCase()}\n\nslate: ${snooze}`);
    commit(app, `feat: a first step\n\nslate: ${long} (part)`);
    commit(app, `feat: half\n\nslate: ${both} (part)`);
    const rest = commit(app, `feat: the rest\n\nslate: ${both}`);
    git(app, "switch", "-q", "-c", "side");
    commit(app, "side work");
    git(app, "switch", "-q", "main");
    git(app, "merge", "-q", "--no-ff", "-m", "Merge branch 'side'", "side");
    commit(app, "release: 2\n\nslate: none");
    const bare = commit(app, "chore: tidy, UTF-8 and all");
    git(app, "tag", "-a", "v2", "-m", "two");
    commit(app, `feat: after the tag\n\nslate: ${quiet}`);

    // --check and --dry-run change nothing.
    const check = await shipped(port, app, { ...opts, check: true });
    expect(check.code).toBe(SHIPPED_PENDING);
    expect(check.lines).toEqual([
      "v2 names 2 items of app not in Done:",
      expect.stringMatching(new RegExp(`^  ${both}\\s+Part, then the rest  \\[Backlog\\]$`)),
      expect.stringMatching(new RegExp(`^  ${snooze}\\s+Snooze  \\[To test\\]$`)),
      "when v2 is out: slate shipped v2",
    ]);
    const dry = await shipped(port, app, { ...opts, dryRun: true });
    expect(dry.code).toBe(0);
    expect(dry.lines.at(-1)).toBe("2 to move to Done, 1 already there, 2 commits name no item");
    expect(await status(snooze)).toBe("to_test");

    const out = await shipped(port, app, opts);
    expect(out.code).toBe(0);
    expect(out.lines).toEqual([
      "v2 (9 commits since v1) in app",
      expect.stringMatching(new RegExp(`^  done        ${both}\\s+Part, then the rest \\(${rest.slice(0, 7)}\\)$`)),
      expect.stringMatching(new RegExp(`^  done        ${snooze}\\s+Snooze \\(${newest.slice(0, 7)}\\)$`)),
      expect.stringMatching(new RegExp(`^  part        ${long}\\s+A long one  \\[In motion\\]$`)),
      `  no item     ${bare.slice(0, 7)}   chore: tidy, UTF-8 and all`,
      expect.stringMatching(/^ {2}no item {5}[0-9a-f]{7} {3}side work$/),
      "2 moved to Done, 1 already there, 2 commits name no item",
    ]);
    expect(await status(snooze)).toBe("done");
    expect(await refs(snooze)).toEqual([newest]);
    expect(await status(both)).toBe("done");
    expect(await status(long)).toBe("in_motion");
    // Before the range, after the tag, never named: left alone.
    expect(await status(old)).toBe("to_test");
    expect(await status(quiet)).toBe("backlog");

    // Again: nothing left, and the check is quiet.
    expect((await shipped(port, app, opts)).lines.at(-1)).toBe("0 moved to Done, 3 already there, 2 commits name no item");
    expect(await shipped(port, app, { ...opts, check: true })).toEqual({ lines: ["v2 (9 commits since v1) in app: nothing left to move to Done"], code: 0 });

    // A named ref and --since; the first tag has no tag before it.
    expect((await shipped(port, app, { ...opts, ref: "HEAD", since: "v2", dryRun: true })).lines).toEqual([
      "HEAD (1 commit since v2) in app",
      expect.stringMatching(new RegExp(`^  would move  ${quiet}\\s+Never named \\([0-9a-f]{7}\\)$`)),
      "1 to move to Done, 0 already there",
    ]);
    expect((await shipped(port, app, { ...opts, ref: "v1" })).lines).toEqual([
      "v1 (2 commits) in app",
      expect.stringMatching(new RegExp(`^  done        ${old}\\s+Shipped before \\([0-9a-f]{7}\\)$`)),
      expect.stringMatching(/^ {2}no item {5}[0-9a-f]{7} {3}init$/),
      "1 moved to Done, 0 already there, 1 commit names no item",
    ]);
    await expect(shipped(port, app, { ...opts, ref: "nope" })).rejects.toThrow("nope is not a commit");
    await expect(shipped(port, app, { ...opts, since: "nope" })).rejects.toThrow("nope is not a commit");
  });

  it("keeps to release tags when slate.releaseTags says which, and reverts finish nothing", { timeout: 60_000 }, async () => {
    const { port, app, add, status } = await setup();
    const early = await add("Before the other tag", "to_test");
    const undone = await add("Reverted", "to_test");
    commit(app, "init 2");
    git(app, "tag", "v1");
    commit(app, `feat: early\n\nslate: ${early}`);
    git(app, "tag", "ext-0.1.4");
    commit(app, `Revert "feat: ${undone}"\n\nThis reverts commit abc.`);
    commit(app, "release: 2\n\nslate: none");
    git(app, "tag", "v2");
    git(app, "tag", "nightly");

    // Any tag: nightly is taken for the release, and ext-0.1.4 cuts the range.
    expect((await shipped(port, app, { ...opts, dryRun: true })).lines[0]).toBe("nightly (2 commits since ext-0.1.4) in app");
    git(app, "config", "slate.releaseTags", "v*");
    const out = await shipped(port, app, opts);
    expect(out.lines[0]).toBe("v2 (3 commits since v1) in app");
    expect(out.lines.at(-1)).toBe("1 moved to Done, 0 already there");
    expect(await status(early)).toBe("done");
    expect(await status(undone)).toBe("to_test");
  });

  it("has nothing to say without a tag, a repository or a project when checking, and says why otherwise", { timeout: 60_000 }, async () => {
    const { port, app } = await setup();
    expect(await shipped(port, app, { ...opts, check: true })).toEqual({ lines: [], code: 0 });
    await expect(shipped(port, app, opts)).rejects.toThrow(/no tag is reachable from HEAD/);

    const plain = tempDir();
    expect(await shipped(port, plain, { ...opts, check: true })).toEqual({ lines: [], code: 0 });
    await expect(shipped(port, plain, opts)).rejects.toThrow(/not in a git repository/);

    const elsewhere = tempDir();
    git(elsewhere, "init", "-q", "-b", "main");
    commit(elsewhere, "init");
    git(elsewhere, "tag", "v1");
    expect(await shipped(port, elsewhere, { ...opts, check: true })).toEqual({ lines: [], code: 0 });
    await expect(shipped(port, elsewhere, opts)).rejects.toThrow(/not inside a registered project/);
  });
});
