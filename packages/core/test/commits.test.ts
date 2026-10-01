import { beforeEach, describe, expect, it } from "vitest";
import { clearGitCache } from "../src/index.js";
import { commit, initRepo } from "./git-helpers.js";
import { setup } from "./helpers.js";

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
    const c1 = commit(project.path, `feat: one\n\nroadboard: ${item.id}`);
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
