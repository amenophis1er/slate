import { describe, expect, it } from "vitest";
import { gitRepo, mkdirs, setup, tempDir } from "./helpers.js";

describe("overview", () => {
  it("counts items by kind, blocked open items, and the next item per project", () => {
    const { services, project, add, workspace } = setup();
    const blocker = add("blocker", { status: "in_motion" });
    const blocked = add("blocked", { status: "in_motion", blockedBy: [blocker.id] });
    add("backlog item");
    add("planned", { status: "planned" });
    add("testing", { status: "to_test" });
    add("shipped", { status: "done" });
    const doneBlocked = add("done but linked", { status: "done" });
    services.links.add({ fromId: blocked.id, toId: doneBlocked.id, kind: "blocks" });

    const { workspaces } = services.overview();
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]).toMatchObject({ id: workspace.id, name: "personal" });
    const p = workspaces[0]!.projects[0]!;
    expect(p).toMatchObject({ id: project.id, name: "app", archived: false });
    expect(p.counts).toEqual({ backlog: 2, active: 2, review: 1, done: 2 });
    expect(p.blocked).toBe(1);
    expect(p.next).toEqual({ id: blocker.id, title: "blocker" });
  });

  it("reports the latest change to a project or its items as lastActivity", () => {
    const { services, project, add } = setup();
    const created = services.overview().workspaces[0]!.projects[0]!;
    expect(created.lastActivity).toBe(project.updatedAt);
    add("first");
    const second = add("second");
    const moved = services.items.move({ id: second.id, status: "in_motion" });
    const latest = [moved.updatedAt, project.updatedAt].sort().at(-1);
    expect(services.overview().workspaces[0]!.projects[0]!.lastActivity).toBe(latest);
  });

  it("agrees with items.next: active before backlog, board order, blocked skipped", () => {
    const { services, project, add } = setup();
    const a = add("a", { status: "planned" });
    const b = add("b");
    expect(services.overview().workspaces[0]!.projects[0]!.next?.id).toBe(services.items.next(project.id).item?.id);
    expect(services.overview().workspaces[0]!.projects[0]!.next?.id).toBe(b.id);
    const c = add("c", { status: "in_motion", blockedBy: [a.id] });
    expect(services.overview().workspaces[0]!.projects[0]!.next?.id).toBe(b.id);
    services.items.move({ id: a.id, status: "done" });
    expect(services.overview().workspaces[0]!.projects[0]!.next?.id).toBe(c.id);
    services.items.move({ id: b.id, status: "done" });
    services.items.move({ id: c.id, status: "to_test" });
    expect(services.overview().workspaces[0]!.projects[0]!.next).toBeNull();
    expect(services.items.next(project.id).item).toBeNull();
  });

  it("uses a project's own statuses over the workspace's", () => {
    const { services, project, add } = setup();
    services.statuses.setForScope({
      scope: { type: "project", id: project.id },
      statuses: [
        { key: "todo", label: "Todo", kind: "backlog", isDefault: true },
        { key: "doing", label: "Doing", kind: "active" },
        { key: "shipped", label: "Shipped", kind: "done" },
      ],
    });
    add("one");
    const doing = add("two", { status: "doing" });
    add("three", { status: "shipped" });
    const p = services.overview().workspaces[0]!.projects[0]!;
    expect(p.counts).toEqual({ backlog: 1, active: 1, review: 0, done: 1 });
    expect(p.next?.id).toBe(doing.id);
  });

  it("lists every workspace by name with all projects, empty and archived included", () => {
    const { services, root } = setup();
    const otherRoot = tempDir();
    const other = services.workspaces.create({ name: "alpha", rootPath: otherRoot });
    services.workspaces.create({ name: "zeta", rootPath: tempDir() });
    const old = services.projects.create({ name: "old", path: gitRepo(mkdirs(root, "old")) });
    services.projects.archive({ id: old.id, archived: true });
    services.projects.create({ name: "lib", path: gitRepo(mkdirs(otherRoot, "lib")), workspaceId: other.id });

    const { workspaces } = services.overview();
    expect(workspaces.map((w) => w.name)).toEqual(["alpha", "personal", "zeta"]);
    expect(workspaces[0]!.projects.map((p) => p.name)).toEqual(["lib"]);
    expect(workspaces[1]!.projects.map((p) => [p.name, p.archived])).toEqual([["app", false], ["old", true]]);
    expect(workspaces[2]!.projects).toEqual([]);
    expect(workspaces[0]!.projects[0]).toMatchObject({ counts: { backlog: 0, active: 0, review: 0, done: 0 }, blocked: 0, next: null });
  });

  it("stays consistent with items.next across many projects and items", () => {
    const { services, root, add } = setup();
    const ids = [services.overview().workspaces[0]!.projects[0]!.id];
    for (let p = 0; p < 9; p++) ids.push(services.projects.create({ name: `p${p}`, path: gitRepo(mkdirs(root, `p${p}`)) }).id);
    const statuses = ["backlog", "planned", "in_motion", "to_test", "done"];
    const created: string[] = [];
    for (let i = 0; i < 400; i++) {
      const item = services.items.create({ projectId: ids[i % ids.length]!, title: `item ${i}`, status: statuses[(i * 7) % 5]! });
      // The item one round earlier is in the same project.
      if (i % 3 === 0 && i >= ids.length) services.links.add({ fromId: created[i - ids.length]!, toId: item.id, kind: "blocks" });
      created.push(item.id);
    }
    add("one more");
    let blockedTotal = 0;
    const started = performance.now();
    const { workspaces } = services.overview();
    expect(performance.now() - started).toBeLessThan(200);
    for (const p of workspaces[0]!.projects) {
      expect(p.next?.id ?? null).toBe(services.items.next(p.id).item?.id ?? null);
      const board = services.items.board({ projectId: p.id, includeDone: true });
      const total = board.columns.reduce((n, c) => n + c.count, 0);
      expect(p.counts.backlog + p.counts.active + p.counts.review + p.counts.done).toBe(total);
      blockedTotal += p.blocked;
      expect(p.blocked).toBe(board.columns.filter((c) => c.kind !== "done").flatMap((c) => c.items).filter((i) => i.blocked).length);
    }
    expect(blockedTotal).toBeGreaterThan(10);
  });
});
