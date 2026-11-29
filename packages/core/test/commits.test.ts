import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { clearGitCache } from "../src/index.js";
import { commit, initRepo, sh } from "./git-helpers.js";
import { mkdirs, setup } from "./helpers.js";

beforeEach(() => clearGitCache());

/** setup() with the project directory turned into a real git repository. */
function withRepo() {
  const s = setup();
  initRepo(s.project.path);
  return s;
}

describe("commit refs", () => {
  it("resolves commit refs on read and reports unknown shas as null", async () => {
    const { add, services, project } = withRepo();
    const sha = commit(project.path, "feat: resolved subject");
    const item = add("x", { refs: [{ type: "commit", target: sha.slice(0, 9) }, { type: "commit", target: "deadbeef" }, { type: "url", target: "https://example.com" }] });
    const refs = (await services.items.getResolved(item.id)).refs;
    const by = (target: string) => refs.find((r) => r.target === target)!;
    expect(by(sha.slice(0, 9)).commit).toMatchObject({ sha, shortSha: sha.slice(0, 7), subject: "feat: resolved subject", author: "Ada Tester" });
    expect(by("deadbeef").commit).toBeNull();
    expect(by("https://example.com/")).not.toHaveProperty("commit");
    expect(await services.refs.resolveForItem(item.id)).toEqual(refs);
    expect(services.items.get(item.id).refs.every((r) => !("commit" in r))).toBe(true);
  });

  it("resolves to null when the project is not a git repository", async () => {
    const { add, services } = setup();
    const item = add("x", { refs: [{ type: "commit", target: "abcdef1" }] });
    expect((await services.items.getResolved(item.id)).refs[0]!.commit).toBeNull();
    expect(await services.items.commits(item.id)).toEqual([]);
  });
});

describe("items.commits", () => {
  it("unifies attached and discovered commits, newest first, without duplicates", async () => {
    const { add, services, project } = withRepo();
    const item = add("x");
    const other = add("y");
    const c1 = commit(project.path, `feat: one\n\nslate: ${item.id}`);
    const c2 = commit(project.path, "chore: attached by hand");
    const c3 = commit(project.path, `fix: two ${item.id}`);
    commit(project.path, `fix: other item ${other.id}`);
    const ref = services.refs.add({ itemId: item.id, type: "commit", target: c2 });
    services.refs.add({ itemId: item.id, type: "commit", target: c3.slice(0, 8) });
    services.refs.add({ itemId: item.id, type: "commit", target: "deadbeef" });
    const list = await services.items.commits(item.id);
    expect(list.map((c) => [c.sha, c.source, c.subject])).toEqual([
      [c3, "ref", `fix: two ${item.id}`],
      [c2, "ref", "chore: attached by hand"],
      [c1, "discovered", "feat: one"],
    ]);
    expect(list[1]!.refId).toBe(ref.id);
    expect(list[2]!.refId).toBeNull();
  });
});

describe("items.move with commit", () => {
  it("moves to done and attaches the resolved full sha in one go, idempotently", async () => {
    const { add, services, project, events } = withRepo();
    const item = add("x", { status: "in_motion" });
    const sha = commit(project.path, `feat: finish ${item.id}`);
    events.length = 0;
    const moved = await services.items.move({ id: item.id, status: "done", commit: sha.slice(0, 7) });
    expect(moved.status).toBe("done");
    expect(moved.completedAt).not.toBeNull();
    expect(moved.refs).toEqual([expect.objectContaining({ type: "commit", target: sha, commit: expect.objectContaining({ subject: `feat: finish ${item.id}` }) })]);
    expect(events.map((e) => e.type)).toEqual(["ref.added", "item.moved"]);
    const again = await services.items.move({ id: item.id, status: "done", commit: sha });
    expect(again.refs).toHaveLength(1);
    expect((await services.items.commits(item.id)).map((c) => c.source)).toEqual(["ref"]);
  });

  it("treats an attached abbreviation of the sha as already attached", async () => {
    const { add, services, project } = withRepo();
    const sha = commit(project.path, "feat: x");
    const item = add("x", { refs: [{ type: "commit", target: sha.slice(0, 7) }] });
    const moved = await services.items.move({ id: item.id, status: "done", commit: sha });
    expect(moved.refs.map((r) => r.target)).toEqual([sha.slice(0, 7)]);
  });

  it("rejects an unknown sha or a destination that is not done, and changes nothing", async () => {
    const { add, services, project } = withRepo();
    commit(project.path, "feat: x");
    const item = add("x");
    await expect(services.items.move({ id: item.id, status: "done", commit: "deadbeef" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringMatching(/commit deadbeef was not found in the git repository at /),
    });
    await expect(services.items.move({ id: item.id, status: "in_motion", commit: "deadbeef" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringMatching(/only recorded when moving into a done column/),
    });
    await expect(services.items.move({ id: item.id, status: "done", commit: "xyz" })).rejects.toMatchObject({ code: "invalid_argument" });
    const after = services.items.get(item.id);
    expect(after.status).toBe("backlog");
    expect(after.refs).toEqual([]);
  });
});

describe("commits across the workspace", () => {
  /** A planning project (`app`, from setup) plus a sibling code project with its own repository. */
  function withSibling() {
    const s = withRepo();
    const codePath = initRepo(mkdirs(s.root, "code"));
    const code = s.services.projects.create({ name: "code", path: codePath });
    return { ...s, code };
  }

  it("discovers commits in sibling repositories, newest first, tagged with their project", async () => {
    const { add, services, project, code } = withSibling();
    const item = add("x");
    const a1 = commit(code.path, `feat: in code\n\nslate: ${item.id}`);
    const p1 = commit(project.path, `docs: plan ${item.id}`);
    const a2 = commit(code.path, `fix: later in code\n\nslate: ${item.id}`);
    commit(code.path, "chore: unrelated");
    const list = await services.items.commits(item.id);
    expect(list.map((c) => [c.sha, c.source, c.projectName])).toEqual([
      [a2, "discovered", "code"],
      [p1, "discovered", "app"],
      [a1, "discovered", "code"],
    ]);
    expect(list[0]).toMatchObject({ projectId: code.id, projectPath: code.path, subject: "fix: later in code" });
    expect(list[1]).toMatchObject({ projectId: project.id, projectPath: project.path });
  });

  it("resolves commit refs in the repository that has the sha, the item's project first", async () => {
    const { add, services, project, code } = withSibling();
    const sibling = commit(code.path, "feat: shipped in code");
    const own = commit(project.path, "docs: planned");
    const item = add("x", { refs: [{ type: "commit", target: sibling.slice(0, 8) }, { type: "commit", target: own }, { type: "commit", target: "deadbeef" }] });
    const refs = (await services.items.getResolved(item.id)).refs;
    const by = (target: string) => refs.find((r) => r.target === target)!.commit;
    expect(by(sibling.slice(0, 8))).toMatchObject({ sha: sibling, projectId: code.id, projectName: "code", projectPath: code.path });
    expect(by(own)).toMatchObject({ sha: own, projectId: project.id, projectName: "app" });
    expect(by("deadbeef")).toBeNull();
    const list = await services.items.commits(item.id);
    expect(list.map((c) => [c.sha, c.source, c.projectId])).toEqual([
      [own, "ref", project.id],
      [sibling, "ref", code.id],
    ]);
  });

  it("move with commit accepts a sha from a sibling repository", async () => {
    const { add, services, code } = withSibling();
    const item = add("x", { status: "in_motion" });
    const sha = commit(code.path, `feat: finish ${item.id}`);
    const moved = await services.items.move({ id: item.id, status: "done", commit: sha.slice(0, 7) });
    expect(moved.status).toBe("done");
    expect(moved.refs).toEqual([expect.objectContaining({ type: "commit", target: sha, commit: expect.objectContaining({ projectId: code.id, projectName: "code" }) })]);
    expect((await services.items.commits(item.id)).map((c) => [c.source, c.projectName])).toEqual([["ref", "code"]]);
    await expect(services.items.move({ id: item.id, status: "done", commit: "deadbeef" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: expect.stringMatching(/not found in any git repository of the workspace \(.*app, .*code\)/),
    });
  });

  it("lists a sha present in two repositories once, under the item's project", async () => {
    const { add, services, project, root } = withRepo();
    const item = add("x");
    const sha = commit(project.path, `feat: shared ${item.id}`);
    const clonePath = path.join(root, "clone");
    sh(root, "clone", "-q", project.path, clonePath);
    const clone = services.projects.create({ name: "a-clone", path: clonePath });
    const list = await services.items.commits(item.id);
    expect(list.map((c) => [c.sha, c.projectName])).toEqual([[sha, "app"]]);
    expect(services.refs.commitSources(services.store.db.prepare("SELECT * FROM projects WHERE id = ?").get(clone.id) as never).map((s) => s.name)).toEqual(["a-clone", "app"]);
  });

  it("reads each repository once and skips projects without one; a lone project reads only itself", async () => {
    const { add, services, project, root } = withRepo();
    const item = add("x");
    const lone = await services.items.commits(item.id);
    expect(lone).toEqual([]);
    expect(services.refs.sourcesForItem(item.id).map((s) => s.name)).toEqual(["app"]);
    const sub = mkdirs(project.path, "packages", "web");
    services.projects.create({ name: "web", path: sub });
    services.projects.create({ name: "notes", path: mkdirs(root, "notes") });
    expect(services.refs.sourcesForItem(item.id).map((s) => s.name)).toEqual(["app"]);
  });
});

describe("items.projectCommits", () => {
  it("counts each item's commits in one pass and lists the newest with their items", async () => {
    const { add, services, project } = withRepo();
    const a = add("a");
    const b = add("b");
    const quiet = add("no commits");
    const c1 = commit(project.path, `feat: a first\n\nslate: ${a.id}`);
    const c2 = commit(project.path, `feat: both\n\nslate: ${a.id}\nslate: ${b.id}`);
    const c3 = commit(project.path, "chore: attached to b by hand");
    commit(project.path, `docs: mentions ${a.id}x, which is not an id`);
    services.refs.add({ itemId: b.id, type: "commit", target: c3.slice(0, 8) });
    services.refs.add({ itemId: b.id, type: "commit", target: c2 });

    const index = await services.items.projectCommits(project.id);
    expect(index.items[a.id]).toEqual({ count: 2, last: { sha: c2, shortSha: c2.slice(0, 7), date: expect.any(String) } });
    expect(index.items[b.id]).toMatchObject({ count: 2, last: { sha: c3 } });
    expect(index.items[quiet.id]).toBeUndefined();
    expect(index.recent.map((c) => [c.sha, c.itemIds.sort()])).toEqual([
      [c3, [b.id]],
      [c2, [a.id, b.id].sort()],
      [c1, [a.id]],
    ]);
    expect(index.recent[0]).toMatchObject({ projectId: project.id, projectName: project.name, subject: "chore: attached to b by hand" });
    expect((await services.items.projectCommits(project.id, { recent: 1 })).recent).toHaveLength(1);
  });

  it("is empty without a repository or without items", async () => {
    const { add, services, project } = setup();
    expect(await services.items.projectCommits(project.id)).toEqual({ items: {}, recent: [] });
    add("x");
    expect(await services.items.projectCommits(project.id)).toEqual({ items: {}, recent: [] });
  });
});

describe("items.syncFromGit", () => {
  it("moves items from git activity only when the project opts in, and never backwards", async () => {
    const { add, services, project } = withRepo();
    const started = add("started");
    const landed = add("landed", { status: "in_motion" });
    const quiet = add("quiet");
    const checking = add("checking", { status: "to_test" });
    commit(project.path, "init");
    sh(project.path, "branch", "-M", "main");
    commit(project.path, `feat: landed on main\n\nslate: ${landed.key}`);
    commit(project.path, `fix: checking ${checking.id}`);
    sh(project.path, "checkout", "-q", "-b", "slate/feature");
    commit(project.path, `wip: started\n\nslate: ${started.key}`);

    expect(await services.items.syncFromGit(project.id)).toEqual([]);
    expect(services.items.get(started.id).status).toBe("backlog");

    services.projects.update({ id: project.id, gitTransitions: true });
    const moved = await services.items.syncFromGit(project.id);
    expect(moved.map((m) => [m.id, m.from, m.to]).sort()).toEqual(
      [
        [started.id, "backlog", "in_motion"],
        [landed.id, "in_motion", "to_test"],
      ].sort(),
    );
    expect(services.items.get(quiet.id).status).toBe("backlog");
    expect(services.items.get(checking.id).status).toBe("to_test");
    expect(await services.items.syncFromGit(project.id)).toEqual([]);

    // Merging the feature into main moves `started` on to review.
    sh(project.path, "checkout", "-q", "main");
    sh(project.path, "merge", "-q", "--ff-only", "slate/feature");
    clearGitCache();
    expect((await services.items.syncFromGit(project.id)).map((m) => [m.id, m.to])).toEqual([[started.id, "to_test"]]);
  });

  it("a commit marked (part) starts an item and never sends it to review", async () => {
    const { add, services, project } = withRepo();
    const long = add("long");
    const pinned = add("pinned");
    commit(project.path, "init");
    sh(project.path, "branch", "-M", "main");
    commit(project.path, `feat: a first step\n\nslate: ${long.key} (part)`);
    const step = commit(project.path, `feat: a step, attached all the same\n\nslate: ${pinned.key} (part)`);
    services.projects.update({ id: project.id, gitTransitions: true });
    services.refs.add({ itemId: pinned.id, type: "commit", target: step });

    // Landed on main, but only as part of the work: active, not review. An attached commit finishes.
    expect((await services.items.syncFromGit(project.id)).map((m) => [m.id, m.to]).sort()).toEqual(
      [
        [long.id, "in_motion"],
        [pinned.id, "to_test"],
      ].sort(),
    );
    expect(await services.items.syncFromGit(project.id)).toEqual([]);
    // The commit is still listed with the item.
    expect((await services.items.commits(long.id)).map((c) => c.subject)).toEqual(["feat: a first step"]);

    commit(project.path, `feat: the last step\n\nslate: ${long.key}`);
    clearGitCache();
    expect((await services.items.syncFromGit(project.id)).map((m) => [m.id, m.to])).toEqual([[long.id, "to_test"]]);
  });

  it("reads a commit naming an item by id and by key as one mention of it", async () => {
    const { add, services, project } = withRepo();
    const both = add("both");
    const half = add("half");
    commit(project.path, "init");
    sh(project.path, "branch", "-M", "main");
    // A (part) on the id is lifted by a plain slate: line naming the key; the id only in the text does not lift one on the key.
    const done = commit(project.path, `feat: ${both.key} again\n\nslate: ${both.id} (part)\nslate: ${both.key}`);
    commit(project.path, `feat: ${half.id} again\n\nslate: ${half.key} (part)`);
    services.projects.update({ id: project.id, gitTransitions: true });
    expect((await services.items.syncFromGit(project.id)).map((m) => [m.id, m.to]).sort()).toEqual(
      [
        [both.id, "to_test"],
        [half.id, "in_motion"],
      ].sort(),
    );
    // Listed once each.
    expect((await services.items.commits(both.id)).map((c) => c.sha)).toEqual([done]);
    expect(await services.items.commits(half.id)).toHaveLength(1);
  });
});
