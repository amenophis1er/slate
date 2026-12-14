import { mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_STATUSES, Store, createServices } from "../src/index.js";
import { codeOf, gitRepo, mkdirs, setup, tempDir, write } from "./helpers.js";

function fresh() {
  const store = Store.open({ memory: true });
  return createServices(store);
}

describe("workspaces", () => {
  it("creates with normalized root and default statuses", () => {
    const services = fresh();
    const root = tempDir();
    const link = path.join(tempDir(), "link");
    symlinkSync(root, link);
    const ws = services.workspaces.create({ name: "personal", rootPath: link });
    expect(ws.rootPath).toBe(root);
    expect(services.statuses.forWorkspace(ws.id).map((s) => [s.key, s.kind, s.isDefault])).toEqual(
      DEFAULT_STATUSES.map((s) => [s.key, s.kind, s.isDefault]),
    );
  });

  it("expands ~ in root paths", () => {
    const services = fresh();
    expect(codeOf(() => services.workspaces.create({ name: "x", rootPath: "~/definitely-not-here-slate" }))).toBe("invalid_argument");
  });

  it("rejects nesting in either direction, duplicate names and missing roots", () => {
    const services = fresh();
    const root = tempDir();
    services.workspaces.create({ name: "outer", rootPath: root });
    expect(codeOf(() => services.workspaces.create({ name: "inner", rootPath: mkdirs(root, "sub") }))).toBe("containment");
    expect(codeOf(() => services.workspaces.create({ name: "parent", rootPath: path.dirname(root) }))).toBe("containment");
    expect(codeOf(() => services.workspaces.create({ name: "outer", rootPath: tempDir() }))).toBe("invalid_argument");
    expect(codeOf(() => services.workspaces.create({ name: "gone", rootPath: path.join(tempDir(), "nope") }))).toBe("invalid_argument");
  });

  it("lists with non-archived project counts and flags missing roots", () => {
    const { services, workspace, project, root } = setup();
    const other = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    services.projects.archive({ id: other.id, archived: true });
    const [ws] = services.workspaces.list();
    expect(ws).toMatchObject({ id: workspace.id, projectCount: 1, missing: false });
    expect(project.workspaceId).toBe(workspace.id);
  });

  it("moves to the folder it moved to, and its projects with it", () => {
    const { services, workspace, project, root, events } = setup();
    const nested = services.projects.create({ name: "lib", path: gitRepo(mkdirs(root, "libs", "lib")) });
    const to = tempDir();
    gitRepo(mkdirs(to, "app"));
    events.length = 0;
    expect(services.workspaces.update({ id: workspace.id, rootPath: to }).rootPath).toBe(to);
    expect(services.projects.get(project.id).path).toBe(path.join(to, "app"));
    expect(services.projects.get(nested.id).path).toBe(path.join(to, "libs", "lib"));
    expect(events.map((e) => e.type).sort()).toEqual(["project.updated", "project.updated", "workspace.updated"]);
    expect(services.projects.resolve(path.join(to, "app")).project?.id).toBe(project.id);

    // A project at the root itself (a repository that is its own workspace) follows too.
    const solo = tempDir();
    const ws2 = services.workspaces.create({ name: "solo", rootPath: solo });
    const p2 = services.projects.create({ name: "solo", path: solo, workspaceId: ws2.id });
    const soloNew = tempDir();
    services.workspaces.update({ id: ws2.id, rootPath: soloNew });
    expect(services.projects.get(p2.id).path).toBe(soloNew);

    expect(codeOf(() => services.workspaces.update({ id: workspace.id, rootPath: path.join(to, "missing") }))).toBe("invalid_argument");
    expect(codeOf(() => services.workspaces.update({ id: workspace.id, rootPath: soloNew }))).toBe("invalid_argument");
    expect(codeOf(() => services.workspaces.update({ id: workspace.id, rootPath: mkdirs(soloNew, "inner") }))).toBe("containment");
    expect(codeOf(() => services.workspaces.update({ id: workspace.id, root: "/x" } as never))).toBe("invalid_argument");
  });

  it("updates the name and rejects clashes", () => {
    const { services, workspace, events } = setup();
    const other = services.workspaces.create({ name: "work", rootPath: tempDir() });
    expect(services.workspaces.update({ id: workspace.id, name: "home" }).name).toBe("home");
    expect(codeOf(() => services.workspaces.update({ id: other.id, name: "home" }))).toBe("invalid_argument");
    expect(events.map((e) => e.type)).toEqual(["workspace.created", "workspace.updated"]);
  });

  it("removes with cascade to projects, items, statuses", () => {
    const { services, workspace, project, add, store, events } = setup();
    services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [{ key: "todo", label: "Todo", kind: "backlog", isDefault: true }] });
    add("a");
    services.workspaces.remove(workspace.id);
    for (const table of ["workspaces", "projects", "items", "statuses"]) {
      expect((store.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0);
    }
    expect(events.at(-1)).toMatchObject({ type: "workspace.deleted", id: workspace.id });
    expect(codeOf(() => services.workspaces.get(workspace.id))).toBe("not_found");
  });

  describe("scan", () => {
    it("finds repos to depth 3, skipping hidden, node_modules and symlinks, without side effects", () => {
      const services = fresh();
      const root = tempDir();
      const ws = services.workspaces.create({ name: "w", rootPath: root });
      gitRepo(mkdirs(root, "a"));
      gitRepo(mkdirs(root, "group", "b"));
      gitRepo(mkdirs(root, "x", "y", "c"));
      gitRepo(mkdirs(root, "x", "y", "z", "too-deep"));
      gitRepo(mkdirs(root, ".hidden", "d"));
      gitRepo(mkdirs(root, "node_modules", "e"));
      gitRepo(mkdirs(root, "a", "nested"));
      write(path.join(root, "worktree", ".git"), "gitdir: /somewhere/.git/worktrees/wt\n");
      const outside = gitRepo(mkdirs(tempDir(), "outside"));
      symlinkSync(outside, path.join(root, "linked"));
      mkdirSync(path.join(root, "plain"));
      services.projects.create({ name: "a", path: path.join(root, "a") });

      const candidates = services.workspaces.scan(ws.id);
      expect(candidates.map((c) => path.relative(root, c.path))).toEqual(["a", "a/nested", "group/b", "worktree", "x/y/c"]);
      expect(candidates.find((c) => c.name === "a")?.registered).toBe(true);
      expect(candidates.find((c) => c.name === "b")).toMatchObject({ name: "b", registered: false });
      expect(services.projects.list()).toHaveLength(1);
    });

    it("includes the root itself when it is a repo", () => {
      const services = fresh();
      const root = gitRepo(tempDir());
      const ws = services.workspaces.create({ name: "w", rootPath: root });
      expect(services.workspaces.scan(ws.id).map((c) => c.path)).toEqual([root]);
    });
  });
});
