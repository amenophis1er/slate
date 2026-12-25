import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_FINDINGS, MAX_REVIEWS, REVIEW_WRITING_MS, SlateError, branchTip, movedBy } from "../src/index.js";
import { commit, sh } from "./git-helpers.js";
import { codeOf, errorOf, mkdirs, setup, tempDir } from "./helpers.js";

const refused = (made: Promise<unknown>) => made.then(() => "made", (err: unknown) => (err instanceof SlateError ? err.code : Promise.reject(err)));

/** An item with a branch of its own at one commit, and a clock to set. */
function reviewing() {
  let at = Date.parse("2026-12-01T10:00:00Z");
  const s = setup({ now: () => new Date(at).toISOString() });
  const dir = path.join(s.root, "app");
  sh(dir, "init", "-q");
  commit(dir, "first");
  const item = s.add("Importer");
  sh(dir, "checkout", "-q", "-b", `slate/${item.key}-importer`);
  const sha = commit(dir, "the importer");
  const { reviews, items } = s.services;
  const agent = <T>(fn: () => T, client = "claude-code") => movedBy("agent", fn, client);
  const start = (reviewer: string, extra: Record<string, unknown> = {}) => agent(() => reviews.start({ itemId: item.id, reviewer, commit: sha, ...extra }));
  const found = (text: string, extra: Record<string, unknown> = {}) => ({ severity: "medium" as const, text, ...extra });
  return { ...s, dir, item, sha, reviews, items, agent, start, found, wait: (ms: number) => void (at += ms), prefix: s.project.key };
}

describe("reviews of an item's work", () => {
  it("keeps several of one commit apart until each has filed", async () => {
    const { reviews, item, sha, start, found, agent, prefix, events } = reviewing();
    const a = await start("Codex", { cwd: undefined });
    const b = await start("Fable");
    expect(a).toMatchObject({ key: `${prefix}-R1`, round: 1, commit: sha, state: "writing", verdict: null, author: { by: "agent", name: "Codex", client: "claude-code" }, others: [] });
    expect(b).toMatchObject({ key: `${prefix}-R2`, round: 1, others: [{ key: `${prefix}-R1`, author: { name: "Codex" }, state: "writing" }] });
    events.length = 0;
    const filed = reviews.file({ id: a.key!, verdict: "changes", findings: [found("Loses the last row", { severity: "high", file: "src/a.ts", line: 12 }), found("Slow")] });
    expect(events.map((e) => [e.type, e.id])).toEqual([["item.reviews", item.id]]);
    expect(filed).toMatchObject({ state: "filed", verdict: "changes", findings: [{ key: `${prefix}-R1.1`, severity: "high", file: "src/a.ts", line: 12, state: "open", settled: null }, { key: `${prefix}-R1.2`, file: null }], others: [{ key: `${prefix}-R2` }] });

    // Fable is still writing: it is told that Codex filed, not what.
    const early = reviews.list({ itemId: item.key! });
    expect(early).toMatchObject({ openFindings: 2, reviews: [{ key: a.key, state: "filed", withheld: true, verdict: null, findings: [] }, { key: b.key, state: "writing" }] });
    expect(JSON.stringify(early)).not.toContain("last row");
    expect(reviews.get({ id: a.id }).findings).toEqual([]);
    expect(codeOf(() => reviews.list({ itemId: item.id, as: b.key! }))).toBe("invalid_argument");
    // Whoever filed, and whoever asks for all of it, reads it.
    expect(reviews.list({ itemId: item.id, as: a.key! }).openFindings).toBe(2);
    expect(reviews.get({ id: a.id, all: true }).findings).toHaveLength(2);

    agent(() => reviews.file({ id: b.id, verdict: "clear" }));
    expect(reviews.list({ itemId: item.id })).toMatchObject({ openFindings: 2, reviews: [{ verdict: "changes" }, { verdict: "clear", findings: [] }] });
    expect(errorOf(() => reviews.file({ id: b.id, verdict: "clear" })).code).toBe("conflict");
  });

  it("does not wait for one that was never filed, and forgets it in the end", async () => {
    const { reviews, item, start, wait, found } = reviewing();
    const gone = await start("Gone");
    const a = await start("Codex");
    reviews.file({ id: a.id, verdict: "changes", findings: [found("Slow")] });
    expect(reviews.list({ itemId: item.id })).toMatchObject({ openFindings: 1, reviews: [{}, { withheld: true }] });
    wait(REVIEW_WRITING_MS);
    expect(reviews.list({ itemId: item.id })).toMatchObject({ openFindings: 1, reviews: [{ id: gone.id, state: "abandoned" }, { id: a.id }] });
    // It can still be filed, until then.
    wait(24 * 60 * 60_000);
    await start("Next");
    expect(codeOf(() => reviews.get({ id: gone.id }))).toBe("not_found");
    expect(reviews.get({ id: a.id }).state).toBe("filed");
  });

  it("settles findings: fixed, declined, duplicate or open again, all or none", async () => {
    const { reviews, items, item, sha, dir, agent, found, prefix } = reviewing();
    const a = await reviews.create({ itemId: item.id, reviewer: "Codex", commit: sha, verdict: "changes", findings: [found("One"), found("Two")] });
    const b = await reviews.create({ itemId: item.id, reviewer: "Fable", commit: sha, verdict: "changes", findings: [found("One again"), found("Three")] });
    const [a1, a2, b1, b2] = [...a.findings, ...b.findings].map((f) => f.key) as [string, string, string, string];
    const fix = commit(dir, "fix");
    const settled = await agent(() =>
      reviews.settle({
        name: "builder",
        findings: [
          { finding: a1.toLowerCase(), state: "fixed", commit: fix.slice(0, 8) },
          { finding: a2, state: "declined", reason: "By design" },
          { finding: b1, state: "duplicate", of: a1 },
        ],
      }),
    );
    expect(settled).toMatchObject([
      { key: a1, state: "fixed", settled: { commit: fix, author: { by: "agent", name: "builder" } } },
      { key: a2, state: "declined", settled: { reason: "By design" } },
      { key: b1, state: "duplicate", settled: { duplicateOf: a1 } },
    ]);
    expect(items.get(item.id).reviews).toMatchObject({ count: 2, openFindings: 1 });
    expect(JSON.stringify(settled)).not.toContain("One again");
    // One that cannot be leaves the others as they were.
    expect(await refused(reviews.settle({ findings: [{ finding: b2, state: "fixed" }, { finding: `${prefix}-R1.9`, state: "fixed" }] }))).toBe("not_found");
    expect(items.get(item.id).reviews!.openFindings).toBe(1);
    for (const wrong of [
      { finding: b2, state: "declined" },
      { finding: b2, state: "duplicate" },
      { finding: b2, state: "duplicate", of: b2 },
      { finding: b2, state: "duplicate", of: b1 },
      { finding: a1, state: "duplicate", of: b2 },
      { finding: b2, state: "open", commit: fix },
      { finding: `${prefix}-R2`, state: "fixed" },
    ]) {
      expect(await refused(reviews.settle({ findings: [wrong as never] })), JSON.stringify(wrong)).toBe("invalid_argument");
    }
    const [again] = await reviews.settle({ findings: [{ finding: a2, state: "open" }] });
    expect(again).toMatchObject({ state: "open", settled: null });
    // Its review deleted, what repeated its finding is open again.
    reviews.remove(a.id);
    expect(reviews.get({ id: b.id }).findings).toMatchObject([{ key: b1, state: "open", settled: null }, { key: b2, state: "open" }]);
  });

  it("knows the branch's latest commit, which reviews cover it, and says so when the item is done", async () => {
    const { reviews, items, item, sha, dir, prefix, project, found, add, wait } = reviewing();
    const move = (status: string) => items.move({ id: item.id, status }) as { warning?: string };
    const a = await reviews.create({ cwd: dir, reviewer: "Codex", verdict: "changes", findings: [found("One")] });
    expect(a).toMatchObject({ itemId: item.id, commit: sha, branch: `slate/${item.key}-importer`, current: true });
    expect(items.board({ projectId: project.id }).columns.flatMap((c) => c.items)[0]!.openFindings).toBe(1);
    expect(move("done").warning).toBe(`a finding of its reviews is still open, and no review of its latest commit (${sha.slice(0, 7)}) is clear`);
    move("in_motion");
    const fix = commit(dir, "fix");
    await reviews.settle({ findings: [{ finding: `${prefix}-R1.1`, state: "fixed", commit: fix }] });
    expect(reviews.list({ itemId: item.id })).toMatchObject({ latest: { commit: fix, fromBranch: true }, reviews: [{ current: false }] });
    expect(items.get(item.id).reviews).toMatchObject({ latest: { commit: fix }, current: [], openFindings: 0 });
    expect(move("done").warning).toBe(`no review of its latest commit (${fix.slice(0, 7)}) is clear`);
    move("in_motion");
    const b = await reviews.create({ cwd: dir, reviewer: "Codex", verdict: "clear" });
    expect(b).toMatchObject({ round: 2, current: true });
    expect(move("done").warning).toBeUndefined();
    // One given up for a newer commit leaves that commit without a clear review, also where no branch says so.
    move("in_motion");
    const other = add("Other");
    await reviews.create({ itemId: other.id, reviewer: "Codex", commit: sha, verdict: "clear" });
    await reviews.start({ itemId: other.id, reviewer: "Gone", commit: fix });
    wait(REVIEW_WRITING_MS);
    expect((items.move({ id: other.id, status: "done" }) as { warning?: string }).warning).toBe(`no review of its latest commit (${fix.slice(0, 7)}) is clear`);
    // Merged and gone: the last commit reviewed is the one that counts.
    sh(dir, "checkout", "-q", "main");
    sh(dir, "branch", "-q", "-D", `slate/${item.key}-importer`);
    expect(reviews.list({ itemId: item.id })).toMatchObject({ latest: { commit: fix, fromBranch: false }, reviews: [{ current: false }, { current: true }] });
  });

  it("finds the item by its pull request, or the branch checked out", async () => {
    const { reviews, services, item, sha, dir, add } = reviewing();
    sh(dir, "remote", "add", "origin", "git@github.com:acme/app.git");
    services.refs.add({ itemId: item.id, type: "pr", target: "42" });
    const of = (extra: Record<string, unknown>) => reviews.start({ reviewer: "Codex", ...extra });
    expect((await of({ pr: "https://github.com/acme/app/pull/42", commit: sha })).itemId).toBe(item.id);
    expect((await of({ pr: "#42", cwd: dir })).itemId).toBe(item.id);
    expect((await of({ cwd: dir })).itemId).toBe(item.id);
    expect(await refused(of({ pr: "https://github.com/other/app/pull/42", commit: sha }))).toBe("not_found");
    expect(await refused(of({ pr: "42", commit: sha }))).toBe("invalid_argument");
    expect(await refused(of({ pr: "nonsense", cwd: dir }))).toBe("invalid_argument");
    expect(await refused(of({ commit: sha }))).toBe("no_context");
    expect(await refused(of({ itemId: item.id }))).toBe("invalid_argument");
    expect(await refused(of({ itemId: item.id, cwd: "app" }))).toBe("invalid_argument");
    services.refs.add({ itemId: add("Another").id, type: "pr", target: "https://github.com/acme/app/pull/42" });
    expect(await refused(of({ pr: "42", cwd: dir }))).toBe("invalid_argument");
  });

  it("is bounded, says what it asks for, and goes with its item", async () => {
    const { reviews, item, sha, start, found, store, services } = reviewing();
    const create = (extra: Record<string, unknown>) => reviews.create({ itemId: item.id, reviewer: "Codex", commit: sha, verdict: "changes", ...extra } as never);
    expect(await refused(create({}))).toBe("invalid_argument");
    expect(await refused(create({ findings: Array.from({ length: MAX_FINDINGS + 1 }, () => found("x")) }))).toBe("invalid_argument");
    expect(await refused(create({ findings: [found("x", { line: 3 })] }))).toBe("invalid_argument");
    expect((await create({ summary: " Rethink\u0007 it. " })).summary).toBe("Rethink it.");
    // Whoever files, it is not the user's word: the page has no reviews to file.
    expect((await movedBy("user", () => create({ verdict: "clear" }))).author).toEqual({ by: null, name: "Codex", client: null });
    for (let i = 2; i < MAX_REVIEWS; i++) await start(`r${i}`);
    expect(await refused(start("one more"))).toBe("reviews_full");
    services.items.remove(item.id);
    expect(store.db.prepare("SELECT (SELECT count(*) FROM reviews) + (SELECT count(*) FROM findings) AS n").get()).toEqual({ n: 0 });
  });

  it("deletes an item whose findings repeat each other's", async () => {
    const { reviews, item, sha, found, services } = reviewing();
    const make = () => reviews.create({ itemId: item.id, reviewer: "Codex", commit: sha, verdict: "changes", findings: [found("x"), found("y")] });
    const [a, b] = [await make(), await make()];
    await reviews.settle({ findings: [{ finding: a.findings[0]!.key, state: "duplicate", of: b.findings[0]!.key }, { finding: b.findings[1]!.key, state: "duplicate", of: a.findings[1]!.key }] });
    services.items.remove(item.id);
    expect(codeOf(() => reviews.get({ id: a.id }))).toBe("not_found");
  });
});

describe("the commits reviews name", () => {
  it("counts the last one reviewed as the latest without a branch, though an earlier round read it first", async () => {
    const { reviews, item } = reviewing();
    for (const commit of ["aaaa1111", "bbbb2222", "aaaa1111"]) await reviews.create({ itemId: item.id, reviewer: "Codex", commit, verdict: "clear" });
    expect(reviews.list({ itemId: item.id })).toMatchObject({ latest: { commit: "aaaa1111" }, reviews: [{ round: 1, current: true }, { round: 2, current: false }, { round: 1, current: true }] });
  });

  it("reads a fix's short sha in each finding's own repository", async () => {
    const { reviews, services, item, dir, root } = reviewing();
    const other = mkdirs(services.workspaces.create({ name: "other", rootPath: tempDir() }).rootPath, "lib");
    sh(other, "init", "-q");
    commit(other, "first");
    const project = services.projects.create({ name: "lib", path: other });
    // Two commits whose shas start alike, one in each.
    const made = (repo: string, message: string) => {
      const who = "Ada <ada@example.invalid> 1767225600 +0000";
      const file = path.join(root, "commit");
      writeFileSync(file, `tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nauthor ${who}\ncommitter ${who}\n\n${message}\n`);
      sh(repo, "mktree", "--missing");
      return sh(repo, "hash-object", "-t", "commit", "-w", file);
    };
    const pair = [made(dir, "fix 91"), made(other, "fix 94")] as const;
    expect(pair[0].slice(0, 4)).toBe(pair[1].slice(0, 4));
    const b = services.items.create({ projectId: project.id, title: "Lib" });
    const of = (itemId: string, sha: string) => reviews.create({ itemId, reviewer: "Codex", commit: sha, verdict: "changes", findings: [{ severity: "low", text: "x" }] });
    const [x, y] = [await of(item.id, pair[0]), await of(b.id, pair[1])];
    const settled = await reviews.settle({ findings: [x, y].map((r) => ({ finding: r.findings[0]!.key, state: "fixed" as const, commit: pair[0].slice(0, 4) })) });
    expect(settled.map((f) => f.settled!.commit)).toEqual(pair);
  });
});

describe("branchTip", () => {
  it("reads a branch loose or packed, from a worktree too, and no path out of the repository", () => {
    const dir = mkdirs(tempDir(), "app");
    sh(dir, "init", "-q");
    const sha = commit(dir, "first");
    sh(dir, "branch", "feat/x");
    const tree = path.join(path.dirname(dir), "tree");
    sh(dir, "worktree", "add", "-q", tree, "feat/x");
    expect([branchTip(dir, "main"), branchTip(tree, "feat/x"), branchTip(dir, "nope"), branchTip(tempDir(), "main")]).toEqual([sha, sha, null, null]);
    sh(dir, "pack-refs", "--all");
    expect([branchTip(dir, "main"), branchTip(tree, "feat/x"), branchTip(dir, "x")]).toEqual([sha, sha, null]);
    for (const bad of ["../../HEAD", "feat/../main", "/main", "", ".git", "feat"]) expect(branchTip(dir, bad), bad).toBeNull();
  });
});
