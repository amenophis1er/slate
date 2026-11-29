import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { changedFiles, clearGitCache } from "../src/index.js";
import { commitFiles, initRepo } from "./git-helpers.js";
import { mkdirs, setup, write } from "./helpers.js";

beforeEach(() => clearGitCache());

const FACTS = {
  schema: 1,
  nodes: [
    { id: "package:@x/core", kind: "package", label: "@x/core", file: "packages/core/package.json", attrs: { dir: "packages/core" } },
    { id: "package:@x/ui", kind: "package", label: "@x/ui", file: "packages/ui/package.json", attrs: { dir: "packages/ui" } },
    { id: "module:packages/core/src/store.ts", kind: "module", label: "packages/core/src/store.ts", file: "packages/core/src/store.ts" },
  ],
  edges: [],
};
const COMPONENTS = {
  schema: 1,
  components: [
    { id: "store", label: "Store", purpose: "SQLite", files: ["packages/core/src/store.ts", "packages/core/migrations/*.sql"] },
    { id: "views", label: "Views", purpose: "React", files: ["packages/ui/src/**"] },
  ],
  edges: [],
};

function withModel(model: { facts?: unknown; components?: unknown } = { facts: FACTS }) {
  const s = setup();
  initRepo(s.project.path);
  const files: Record<string, string> = { "README.md": "hello\n" };
  if (model.facts) files["docs/architecture/facts.json"] = JSON.stringify(model.facts);
  if (model.components) files["docs/architecture/components.json"] = JSON.stringify(model.components);
  commitFiles(s.project.path, "chore: init", files);
  return s;
}

describe("changedFiles", () => {
  it("lists a commit's added, changed and deleted files against its first parent, cached per sha", async () => {
    const s = setup();
    const dir = initRepo(s.project.path);
    const root = commitFiles(dir, "root", { "a.txt": "1", "src/deep/b.ts": "1", "src/c.ts": "1" });
    const next = commitFiles(dir, "next", { "a.txt": "2", "src/c.ts": null, "src/deep/d.ts": "1", "docs/e.md": "1" });
    const same = commitFiles(dir, "empty", {});
    const diffs = await changedFiles(dir, [root, next, same, "f".repeat(40), "not-a-sha"]);
    expect(diffs.get(root)).toEqual({ files: ["a.txt", "src/c.ts", "src/deep/b.ts"], truncated: false });
    expect(diffs.get(next)).toEqual({ files: ["a.txt", "docs/e.md", "src/c.ts", "src/deep/d.ts"], truncated: false });
    expect(diffs.get(same)).toEqual({ files: [], truncated: false });
    expect(diffs.has("f".repeat(40))).toBe(false);
    expect(diffs.has("not-a-sha")).toBe(false);
    expect((await changedFiles(dir, [next])).get(next)).toBe(diffs.get(next));
  });

  it("stops at the cap and says so", async () => {
    const s = setup();
    const dir = initRepo(s.project.path);
    const sha = commitFiles(dir, "many", { "a/1": "1", "a/2": "1", "b/3": "1", "c": "1" });
    const diff = (await changedFiles(dir, [sha], 2)).get(sha)!;
    expect(diff.truncated).toBe(true);
    expect(diff.files).toHaveLength(2);
  });

  it("finds nothing outside a repository", async () => {
    const { project } = setup();
    expect((await changedFiles(project.path, ["a".repeat(40)])).size).toBe(0);
  });
});

describe("touch.forItem", () => {
  it("maps an item's commits to packages by the longest directory, the rest to Other", async () => {
    const { add, services, project } = withModel();
    const item = add("x");
    const c1 = commitFiles(project.path, `feat: core\n\nslate: ${item.id}`, { "packages/core/src/store.ts": "1", "packages/core/package.json": "{}" });
    commitFiles(project.path, `fix: ui ${item.id}`, { "packages/ui/src/App.tsx": "1", "packages/core/src/store.ts": "2", "scripts/x.sh": "1" });
    commitFiles(project.path, "chore: unrelated", { "packages/ui/src/Other.tsx": "1" });
    const touch = await services.touch.forItem(item.id);
    expect(touch).toMatchObject({ itemId: item.id, model: "packages", commits: 2, truncated: false });
    expect(touch.components.map((c) => [c.id, c.label, c.kind, c.files, c.commits])).toEqual([
      ["package:@x/core", "@x/core", "package", 2, 2],
      ["package:@x/ui", "@x/ui", "package", 1, 1],
      ["other", "Other", "other", 1, 1],
    ]);
    expect(touch.components[0]!.paths).toEqual(["packages/core/package.json", "packages/core/src/store.ts"]);
    // attached commit refs count the same as mentions
    const ref = services.refs.add({ itemId: add("y").id, type: "commit", target: c1 });
    expect((await services.touch.forItem(ref.itemId)).components.map((c) => c.id)).toEqual(["package:@x/core"]);
  });

  it("prefers components.json globs and falls back to packages per file", async () => {
    const { add, services, project } = withModel({ facts: FACTS, components: COMPONENTS });
    const item = add("x");
    commitFiles(project.path, `feat: ${item.id}`, {
      "packages/core/src/store.ts": "1",
      "packages/core/migrations/0001.sql": "1",
      "packages/core/src/other.ts": "1",
      "packages/ui/src/deep/App.tsx": "1",
    });
    const touch = await services.touch.forItem(item.id);
    expect(touch.model).toBe("components");
    expect(touch.components.map((c) => [c.id, c.kind, c.files])).toEqual([
      ["store", "component", 2],
      ["package:@x/core", "package", 1],
      ["views", "component", 1],
    ]);
  });

  it("re-reads the model when it changes, and has none without one", async () => {
    const { add, services, project } = withModel({});
    const item = add("x");
    commitFiles(project.path, `feat: ${item.id}`, { "packages/core/a.ts": "1" });
    expect(await services.touch.forItem(item.id)).toMatchObject({ model: null, commits: 1, components: [] });
    write(path.join(project.path, "docs/architecture/facts.json"), JSON.stringify(FACTS));
    expect((await services.touch.forItem(item.id)).components.map((c) => c.id)).toEqual(["package:@x/core"]);
  });

  it("reports no commits for an item without any", async () => {
    const { add, services } = withModel();
    expect(await services.touch.forItem(add("x").id)).toMatchObject({ model: "packages", commits: 0, components: [] });
  });

  it("reads paths relative to a project in a subdirectory of its repository", async () => {
    const s = setup();
    const repo = initRepo(mkdirs(s.root, "mono"));
    const sub = mkdirs(repo, "apps", "web");
    const project = s.services.projects.create({ name: "web", path: sub });
    commitFiles(repo, "chore: model", { "apps/web/docs/architecture/facts.json": JSON.stringify(FACTS) });
    const item = s.services.items.create({ projectId: project.id, title: "x" });
    commitFiles(repo, `feat: ${item.id}`, { "apps/web/packages/core/a.ts": "1", "packages/core/a.ts": "1" });
    const touch = await s.services.touch.forItem(item.id);
    expect(touch.components.map((c) => [c.id, c.paths])).toEqual([
      ["package:@x/core", ["packages/core/a.ts"]],
      ["other", ["../../packages/core/a.ts"]],
    ]);
  });
});

describe("touch.forMilestone", () => {
  it("aggregates the items of a milestone, counting items and distinct files per component", async () => {
    const { add, services, project } = withModel();
    const a = add("a", { milestone: "M1" });
    const b = add("b", { milestone: "M1" });
    const c = add("c", { milestone: "M2" });
    const d = add("d");
    commitFiles(project.path, `feat: ${a.id}`, { "packages/core/x.ts": "1", "packages/ui/y.ts": "1" });
    commitFiles(project.path, `feat: ${b.id} and ${c.id}`, { "packages/core/x.ts": "2", "packages/core/z.ts": "1" });
    commitFiles(project.path, `feat: ${d.id}`, { "README.md": "2" });

    const m1 = await services.touch.forMilestone(project.id, "M1");
    expect(m1).toMatchObject({ projectId: project.id, milestone: "M1", all: false, model: "packages", items: 2, commits: 2, truncated: false });
    expect(m1.components.map((x) => [x.id, x.items, x.files, x.commits])).toEqual([
      ["package:@x/core", 2, 2, 2],
      ["package:@x/ui", 1, 1, 1],
    ]);

    const m2 = await services.touch.forMilestone(project.id, "M2");
    expect(m2.components.map((x) => [x.id, x.items, x.files])).toEqual([["package:@x/core", 1, 2]]);

    const none = await services.touch.forMilestone(project.id, null);
    expect(none).toMatchObject({ milestone: null, all: false, items: 1 });
    expect(none.components.map((x) => [x.id, x.items, x.files])).toEqual([["other", 1, 1]]);

    const all = await services.touch.forMilestone(project.id);
    expect(all).toMatchObject({ all: true, items: 4, commits: 3 });
    expect(all.components.map((x) => [x.id, x.items, x.files])).toEqual([
      ["package:@x/core", 3, 2],
      ["package:@x/ui", 1, 1],
      ["other", 1, 1],
    ]);

    expect(await services.touch.forMilestone(project.id, "Nothing here")).toMatchObject({ items: 0, commits: 0, components: [] });
  });
});
