import { rmSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { clearGitCache, findCommitsMentioning, locateRepo, resolveCommit } from "../src/git.js";
import { commit, initRepo, sh } from "./git-helpers.js";
import { mkdirs, tempDir } from "./helpers.js";

const A = "AbCdE12345";
const B = "zz_yy-xx99";

beforeEach(() => clearGitCache());

describe("resolveCommit", () => {
  it("resolves full and abbreviated shas with subject, author and date", async () => {
    const repo = initRepo(tempDir());
    const sha = commit(repo, `feat: first thing\n\nbody text\nroadboard: ${A}`);
    const full = await resolveCommit(repo, sha);
    expect(full).toEqual({ sha, shortSha: sha.slice(0, 7), subject: "feat: first thing", author: "Ada Tester", date: expect.stringMatching(/^2026-01-01T/) });
    expect(await resolveCommit(repo, sha.slice(0, 8).toUpperCase())).toEqual(full);
  });

  it("returns null for unknown, malformed and non-commit shas", async () => {
    const repo = initRepo(tempDir());
    commit(repo, "one");
    expect(await resolveCommit(repo, "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef")).toBeNull();
    expect(await resolveCommit(repo, "deadbee")).toBeNull();
    expect(await resolveCommit(repo, "not-a-sha")).toBeNull();
    expect(await resolveCommit(repo, sh(repo, "rev-parse", "HEAD^{tree}"))).toBeNull();
  });

  it("returns null when the path is missing, not a repository, or has an empty .git", async () => {
    const dir = tempDir();
    expect(await resolveCommit(path.join(dir, "nope"), "abcdef1")).toBeNull();
    expect(await resolveCommit(dir, "abcdef1")).toBeNull();
    mkdirs(dir, "fake", ".git");
    expect(await resolveCommit(path.join(dir, "fake"), "abcdef1")).toBeNull();
    expect(await findCommitsMentioning(path.join(dir, "fake"), [A])).toEqual([]);
  });

  it("returns null in a repository with no commits yet", async () => {
    const repo = initRepo(tempDir());
    expect(await resolveCommit(repo, "abcdef1")).toBeNull();
    expect(await findCommitsMentioning(repo, [A])).toEqual([]);
  });
});

describe("findCommitsMentioning", () => {
  it("finds commits mentioning any id as a whole token, newest first", async () => {
    const repo = initRepo(tempDir());
    const c1 = commit(repo, `fix: one\n\nroadboard: ${A}`);
    commit(repo, "chore: unrelated");
    const c3 = commit(repo, `feat: two (${A}, ${B})`);
    commit(repo, `docs: not a match x${A}`);
    const found = await findCommitsMentioning(repo, [A, B]);
    expect(found.map((c) => [c.itemId, c.sha, c.subject])).toEqual([
      [A, c3, `feat: two (${A}, ${B})`],
      [B, c3, `feat: two (${A}, ${B})`],
      [A, c1, "fix: one"],
    ]);
    expect(found[0]).toMatchObject({ shortSha: c3.slice(0, 7), author: "Ada Tester" });
    expect(await findCommitsMentioning(repo, [])).toEqual([]);
  });

  it("stops after limit commits from HEAD", async () => {
    const repo = initRepo(tempDir());
    commit(repo, `old ${A}`);
    commit(repo, "a");
    commit(repo, "b");
    expect(await findCommitsMentioning(repo, [A], { limit: 2 })).toEqual([]);
    expect(await findCommitsMentioning(repo, [A], { limit: 3 })).toHaveLength(1);
  });

  it("sees a new commit as soon as HEAD moves", async () => {
    const repo = initRepo(tempDir());
    commit(repo, `first ${A}`);
    expect(await findCommitsMentioning(repo, [A])).toHaveLength(1);
    commit(repo, `second ${A}`);
    expect(await findCommitsMentioning(repo, [A])).toHaveLength(2);
  });

  it("reads through a linked worktree", async () => {
    const root = tempDir();
    const main = initRepo(mkdirs(root, "main"));
    const c1 = commit(main, `feat: base ${A}`);
    sh(main, "worktree", "add", "-q", "-b", "side", path.join(root, "wt"));
    const wt = path.join(root, "wt");
    const c2 = commit(wt, `feat: on the side ${A}`);
    expect(locateRepo(wt)).toEqual({ gitdir: path.join(main, ".git"), headDir: path.join(main, ".git", "worktrees", "wt") });
    expect((await findCommitsMentioning(wt, [A])).map((c) => c.sha)).toEqual([c2, c1]);
    expect((await findCommitsMentioning(main, [A])).map((c) => c.sha)).toEqual([c1]);
    expect((await resolveCommit(wt, c2.slice(0, 10)))?.subject).toBe(`feat: on the side ${A}`);
    expect(await resolveCommit(path.join(wt, "nested-not-there"), c2)).toBeNull();
  });

  it("reads a subdirectory of a repository", async () => {
    const repo = initRepo(tempDir());
    const c1 = commit(repo, `x ${A}`);
    const sub = mkdirs(repo, "packages", "a");
    expect((await findCommitsMentioning(sub, [A])).map((c) => c.sha)).toEqual([c1]);
  });

  it("stops at the boundary of a shallow clone", async () => {
    const root = tempDir();
    const origin = initRepo(mkdirs(root, "origin"));
    commit(origin, `old ${A}`);
    commit(origin, "middle");
    const tip = commit(origin, `tip ${A}`);
    sh(root, "clone", "-q", "--depth", "2", `file://${origin}`, "shallow");
    const shallow = path.join(root, "shallow");
    expect((await findCommitsMentioning(shallow, [A])).map((c) => c.sha)).toEqual([tip]);
    expect((await resolveCommit(shallow, tip))?.subject).toBe(`tip ${A}`);
  });

  it("reads packed objects and packed refs, in a bare repository and a normal one", async () => {
    const root = tempDir();
    const repo = initRepo(mkdirs(root, "packed"));
    const c1 = commit(repo, `one ${A}`);
    const c2 = commit(repo, `two ${A}`);
    sh(repo, "gc", "-q");
    sh(repo, "pack-refs", "--all");
    rmSync(path.join(repo, ".git", "refs", "heads", "main"), { force: true });
    expect((await findCommitsMentioning(repo, [A])).map((c) => c.sha)).toEqual([c2, c1]);
    expect((await resolveCommit(repo, c1.slice(0, 7)))?.subject).toBe(`one ${A}`);

    sh(root, "clone", "-q", "--bare", repo, "bare.git");
    const bare = path.join(root, "bare.git");
    expect((await findCommitsMentioning(bare, [A])).map((c) => c.sha)).toEqual([c2, c1]);
  });
});
