import path from "node:path";
import { rmSync, symlinkSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codeOf, errorOf, gitRepo, mkdirs, setup, tempDir, write } from "./helpers.js";

describe("projects", () => {
  it("infers the workspace from the path and normalizes it", () => {
    const { services, root, workspace } = setup();
    const repo = mkdirs(root, "lib");
    const link = path.join(tempDir(), "lib-link");
    symlinkSync(repo, link);
    const project = services.projects.create({ name: "lib", path: link, description: "a lib" });
    expect(project).toMatchObject({ workspaceId: workspace.id, path: repo, description: "a lib", milestones: [], archived: false, inheritsStatuses: true });
    expect(project.statuses).toHaveLength(5);
  });

  it("is idempotent on path", () => {
    const { services, project, events } = setup();
    const again = services.projects.create({ name: "other-name", path: project.path });
    expect(again.id).toBe(project.id);
    expect(again.name).toBe("app");
    expect(events).toEqual([]);
  });

  it("suffixes colliding names", () => {
    const { services, root } = setup();
    expect(services.projects.create({ name: "app", path: mkdirs(root, "x", "app") }).name).toBe("app-2");
    expect(services.projects.create({ name: "app", path: mkdirs(root, "y", "app") }).name).toBe("app-3");
  });

  it("moves to the folder its repository moved to, and refuses a folder that cannot be its home", () => {
    const { services, project, root, events } = setup();
    const item = services.items.create({ projectId: project.id, title: "kept", refs: [{ type: "file", target: "src/a.ts" }] });
    const moved = gitRepo(mkdirs(root, "org", "app"));
    events.length = 0;
    const after = services.projects.update({ id: project.id, path: moved });
    expect(after.path).toBe(moved);
    expect(events.map((e) => e.type)).toEqual(["project.updated"]);
    expect(services.projects.resolve(moved).project?.id).toBe(project.id);
    expect(services.items.get(item.id).refs[0]!.target).toBe("src/a.ts");

    expect(errorOf(() => services.projects.update({ id: project.id, path: path.join(root, "nowhere") })).message).toMatch(/does not exist/);
    expect(codeOf(() => services.projects.update({ id: project.id, path: tempDir() }))).toBe("containment");
    expect(errorOf(() => services.projects.update({ id: project.id, path: mkdirs(moved, "src") })).message).toMatch(/inside the git repository .*; give the repository's top folder/);
    const lib = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    expect(codeOf(() => services.projects.update({ id: project.id, path: lib.path }))).toBe("conflict");
    // A plain folder (no git) is accepted, as at creation.
    expect(services.projects.update({ id: project.id, path: mkdirs(root, "plain") }).path).toBe(path.join(root, "plain"));
  });

  it("says to move the workspace when the project's move leaves a workspace whose folder is gone", () => {
    const { services } = setup();
    const old = tempDir();
    const ws = services.workspaces.create({ name: "crm", rootPath: old });
    const p = services.projects.create({ name: "crm", path: old, workspaceId: ws.id });
    rmSync(old, { recursive: true });
    expect(errorOf(() => services.projects.update({ id: p.id, path: tempDir() })).message).toMatch(/move the workspace \(slate ws path "crm" <folder>\)/);
  });

  it("refuses a field it does not know instead of dropping it", () => {
    const { services, project } = setup();
    expect(codeOf(() => services.projects.update({ id: project.id, folder: "/x" } as never))).toBe("invalid_argument");
  });

  it("enforces containment", () => {
    const { services, workspace } = setup();
    const outside = tempDir();
    expect(codeOf(() => services.projects.create({ name: "o", path: outside }))).toBe("containment");
    expect(codeOf(() => services.projects.create({ name: "o", path: outside, workspaceId: workspace.id }))).toBe("containment");
  });

  it("lists, filters archived, updates, archives, removes", () => {
    const { services, project, root, workspace, events } = setup();
    const lib = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    services.projects.archive({ id: lib.id, archived: true });
    expect(services.projects.list().map((p) => p.name)).toEqual(["app"]);
    expect(services.projects.list({ workspaceId: workspace.id, includeArchived: true }).map((p) => p.name)).toEqual(["app", "lib"]);
    expect(services.projects.update({ id: project.id, name: "app2", description: "d" })).toMatchObject({ name: "app2", description: "d" });
    expect(services.projects.update({ id: project.id, description: null }).description).toBeNull();
    expect(codeOf(() => services.projects.update({ id: project.id, name: "lib" }))).toBe("invalid_argument");
    services.projects.remove(lib.id);
    expect(codeOf(() => services.projects.get(lib.id))).toBe("not_found");
    expect(events.map((e) => e.type)).toEqual(["project.created", "project.updated", "project.updated", "project.updated", "project.deleted"]);
  });

  it("removes cascades items and own statuses", () => {
    const { services, project, add, store } = setup();
    services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [{ key: "todo", label: "Todo", kind: "backlog", isDefault: true }] });
    add("a");
    services.projects.remove(project.id);
    expect((store.db.prepare("SELECT count(*) AS n FROM items").get() as { n: number }).n).toBe(0);
    expect((store.db.prepare("SELECT count(*) AS n FROM statuses WHERE scope_type = 'project'").get() as { n: number }).n).toBe(0);
  });

  it("flags missing paths without deleting them", () => {
    const { services, root, store } = setup();
    const dir = mkdirs(root, "gone");
    const p = services.projects.create({ name: "gone", path: dir });
    store.db.prepare("UPDATE projects SET path = ? WHERE id = ?").run(path.join(root, "vanished"), p.id);
    expect(services.projects.get(p.id).missing).toBe(true);
  });

  describe("milestones", () => {
    it("appends unknown milestones on use, in order", () => {
      const { services, project, add, events } = setup();
      add("a", { milestone: "v1" });
      add("b", { milestone: "v2" });
      add("c", { milestone: "v1" });
      services.items.update({ id: add("d").id, milestone: "mvp" });
      expect(services.projects.get(project.id).milestones).toEqual(["v1", "v2", "mvp"]);
      expect(events.filter((e) => e.type === "project.updated")).toHaveLength(3);
    });

    it("reorders freely and allows removing unused names", () => {
      const { services, project, add } = setup();
      add("a", { milestone: "v1" });
      services.projects.update({ id: project.id, milestones: ["v0", "v1", "v2"] });
      expect(services.projects.update({ id: project.id, milestones: ["v2", "v1"] }).milestones).toEqual(["v2", "v1"]);
    });

    it("rejects removing a used milestone without remap", () => {
      const { services, project, add } = setup();
      add("a", { milestone: "v1" });
      add("b", { milestone: "v1" });
      const err = errorOf(() => services.projects.update({ id: project.id, milestones: ["v2"] }));
      expect(err.code).toBe("milestone_in_use");
      expect(err.data).toEqual({ milestones: [{ name: "v1", count: 2 }] });
      expect(services.projects.get(project.id).milestones).toEqual(["v1"]);
    });

    it("remaps items to another milestone or to unscheduled", () => {
      const { services, project, add } = setup();
      const a = add("a", { milestone: "v1" });
      const b = add("b", { milestone: "beta" });
      const updated = services.projects.update({ id: project.id, milestones: ["v2"], remap: { v1: "v2", beta: null } });
      expect(updated.milestones).toEqual(["v2"]);
      expect(services.items.get(a.id)).toMatchObject({ milestone: "v2", revision: 2 });
      expect(services.items.get(b.id).milestone).toBeNull();
    });

    it("appends a remap target that is not in the new list", () => {
      const { services, project, add } = setup();
      add("a", { milestone: "v1" });
      expect(services.projects.update({ id: project.id, milestones: [], remap: { v1: "later" } }).milestones).toEqual(["later"]);
    });

    it("rejects duplicate names", () => {
      const { services, project } = setup();
      expect(codeOf(() => services.projects.update({ id: project.id, milestones: ["a", "a"] }))).toBe("invalid_argument");
    });
  });

  describe("resolve", () => {
    it("matches cwd or the nearest ancestor that is a project", () => {
      const { services, project, workspace } = setup();
      const deep = mkdirs(project.path, "src", "lib");
      expect(services.projects.resolve(project.path).project?.id).toBe(project.id);
      const ctx = services.projects.resolve(deep);
      expect(ctx.project?.id).toBe(project.id);
      expect(ctx.workspace?.id).toBe(workspace.id);
    });

    it("prefers the innermost project", () => {
      const { services, project } = setup();
      const inner = services.projects.create({ name: "inner", path: mkdirs(project.path, "packages", "inner") });
      expect(services.projects.resolve(mkdirs(inner.path, "src")).project?.id).toBe(inner.id);
    });

    it("follows a git worktree .git file to the main repo (commondir)", () => {
      const { services, project } = setup();
      const gitdir = mkdirs(project.path, ".git", "worktrees", "feature");
      write(path.join(gitdir, "commondir"), "../..\n");
      const worktree = mkdirs(tempDir(), "feature");
      write(path.join(worktree, ".git"), `gitdir: ${gitdir}\n`);
      const ctx = services.projects.resolve(mkdirs(worktree, "src"));
      expect(ctx.project?.id).toBe(project.id);
    });

    it("follows a relative gitdir without commondir", () => {
      const { services, project, root } = setup();
      mkdirs(project.path, ".git", "worktrees", "wt");
      const worktree = mkdirs(root, "wt");
      write(path.join(worktree, ".git"), "gitdir: app/.git/worktrees/wt".replace("app", path.relative(worktree, project.path)));
      expect(services.projects.resolve(worktree).project?.id).toBe(project.id);
    });

    it("stops at a regular .git directory", () => {
      const { services, root, workspace } = setup();
      const repo = gitRepo(mkdirs(root, "unregistered"));
      const ctx = services.projects.resolve(repo);
      expect(ctx.project).toBeNull();
      expect(ctx.workspace?.id).toBe(workspace.id);
    });

    it("yields a workspace without project inside the root", () => {
      const { services, root, workspace } = setup();
      expect(services.projects.resolve(mkdirs(root, "scratch"))).toMatchObject({ workspace: { id: workspace.id }, project: null });
    });

    it("yields a worktree's main repo workspace when the worktree is elsewhere and unregistered", () => {
      const { services, root, workspace } = setup();
      const main = gitRepo(mkdirs(root, "main"));
      const gitdir = mkdirs(main, ".git", "worktrees", "wt");
      const worktree = mkdirs(tempDir(), "wt");
      write(path.join(worktree, ".git"), `gitdir: ${gitdir}`);
      expect(services.projects.resolve(worktree)).toMatchObject({ workspace: { id: workspace.id }, project: null });
    });

    it("yields nothing outside every workspace", () => {
      const { services } = setup();
      expect(services.projects.resolve(tempDir())).toEqual({ workspace: null, project: null, branch: null, item: null });
    });

    it("require() distinguishes no_project and no_context", () => {
      const { services, root, project } = setup();
      expect(services.projects.require({ cwd: project.path }).id).toBe(project.id);
      expect(services.projects.require({ projectId: project.id, cwd: tempDir() }).id).toBe(project.id);
      const noProject = errorOf(() => services.projects.require({ cwd: mkdirs(root, "scratch") }));
      expect(noProject.code).toBe("no_project");
      expect(noProject.data).toMatchObject({ projects: [{ id: project.id }], suggestion: { tool: "create_project" } });
      expect(codeOf(() => services.projects.require({ cwd: tempDir() }))).toBe("no_context");
      expect(codeOf(() => services.projects.require({}))).toBe("no_context");
    });
  });

  it("is found by its key, in any case, and by a key it had before", () => {
    const { services, project } = setup();
    expect(services.projects.get(project.key!).id).toBe(project.id);
    expect(services.projects.get(project.key!.toLowerCase()).id).toBe(project.id);
    services.projects.update({ id: project.id, key: "NEW" });
    expect(services.projects.get("new").id).toBe(project.id);
    expect(services.projects.get(project.key!).key).toBe("NEW");
    // Removed by its key, it is gone; nothing else is.
    services.items.create({ projectId: project.id, title: "Kept with its project" });
    services.projects.remove("new");
    expect(codeOf(() => services.projects.get(project.id))).toBe("not_found");
    expect(codeOf(() => services.projects.get("ZZZ"))).toBe("not_found");
  });
});
