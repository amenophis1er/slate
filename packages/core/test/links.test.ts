import { describe, expect, it } from "vitest";
import { codeOf, mkdirs, setup, tempDir } from "./helpers.js";

describe("links", () => {
  it("blocks: derived blocked flag follows the blocker's done state", () => {
    const { add, services } = setup();
    const a = add("a");
    const b = add("b");
    services.links.add({ fromId: a.id, toId: b.id, kind: "blocks" });
    expect(services.items.get(b.id).blocked).toBe(true);
    expect(services.items.get(a.id).blocked).toBe(false);
    expect(services.items.get(a.id).links.blocks.map((l) => l.id)).toEqual([b.id]);
    services.items.move({ id: a.id, status: "done" });
    expect(services.items.get(b.id).blocked).toBe(false);
    expect(services.items.get(b.id).links.blockedBy[0]).toMatchObject({ id: a.id, done: true });
    services.items.move({ id: a.id, status: "in_motion" });
    expect(services.items.get(b.id).blocked).toBe(true);
  });

  it("blocked while any blocker is not done", () => {
    const { add, services } = setup();
    const a = add("a");
    const b = add("b");
    const c = add("c", { blockedBy: [a.id, b.id] });
    services.items.move({ id: a.id, status: "done" });
    expect(services.items.get(c.id).blocked).toBe(true);
    services.items.move({ id: b.id, status: "done" });
    expect(services.items.get(c.id).blocked).toBe(false);
  });

  it("rejects cycles of any length and self links", () => {
    const { add, services } = setup();
    const [a, b, c] = [add("a"), add("b"), add("c")];
    services.links.add({ fromId: a.id, toId: b.id, kind: "blocks" });
    services.links.add({ fromId: b.id, toId: c.id, kind: "blocks" });
    expect(codeOf(() => services.links.add({ fromId: b.id, toId: a.id, kind: "blocks" }))).toBe("link_cycle");
    expect(codeOf(() => services.links.add({ fromId: c.id, toId: a.id, kind: "blocks" }))).toBe("link_cycle");
    expect(codeOf(() => services.links.add({ fromId: a.id, toId: a.id, kind: "blocks" }))).toBe("invalid_argument");
    expect(codeOf(() => add("d", { blockedBy: ["x"] }))).toBe("not_found");
    services.links.add({ fromId: a.id, toId: c.id, kind: "blocks" });
    services.links.add({ fromId: c.id, toId: a.id, kind: "relates" });
  });

  it("relates is symmetric and stored once", () => {
    const { add, services, store } = setup();
    const [a, b] = [add("a"), add("b")];
    const first = services.links.add({ fromId: b.id, toId: a.id, kind: "relates" });
    services.links.add({ fromId: a.id, toId: b.id, kind: "relates" });
    expect(first.fromId < first.toId).toBe(true);
    expect((store.db.prepare("SELECT count(*) AS n FROM item_links").get() as { n: number }).n).toBe(1);
    expect(services.items.get(a.id).links.relates.map((l) => l.id)).toEqual([b.id]);
    expect(services.items.get(b.id).links.relates.map((l) => l.id)).toEqual([a.id]);
    expect(services.items.get(b.id).blocked).toBe(false);
    services.links.remove({ fromId: b.id, toId: a.id, kind: "relates" });
    expect(services.items.get(a.id).links.relates).toEqual([]);
  });

  it("adding an existing link is idempotent and emits once", () => {
    const { add, services, events } = setup();
    const [a, b] = [add("a"), add("b")];
    events.length = 0;
    services.links.add({ fromId: a.id, toId: b.id, kind: "blocks" });
    services.links.add({ fromId: a.id, toId: b.id, kind: "blocks" });
    expect(events.map((e) => e.type)).toEqual(["link.added"]);
  });

  it("allows cross-project links in one workspace, rejects across workspaces, emits per project", () => {
    const { add, services, root, events } = setup();
    const lib = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    const x = services.items.create({ projectId: lib.id, title: "x" });
    const a = add("a");
    events.length = 0;
    services.links.add({ fromId: x.id, toId: a.id, kind: "blocks" });
    expect(services.items.get(a.id).blocked).toBe(true);
    expect(events.map((e) => e.projectId).sort()).toEqual([a.projectId, lib.id].sort());

    const otherRoot = tempDir();
    services.workspaces.create({ name: "work", rootPath: otherRoot });
    const foreign = services.projects.create({ name: "f", path: mkdirs(otherRoot, "f") });
    const f = services.items.create({ projectId: foreign.id, title: "f" });
    expect(codeOf(() => services.links.add({ fromId: f.id, toId: a.id, kind: "blocks" }))).toBe("invalid_argument");
  });

  it("removing a missing link is not_found", () => {
    const { add, services } = setup();
    const [a, b] = [add("a"), add("b")];
    expect(codeOf(() => services.links.remove({ fromId: a.id, toId: b.id, kind: "blocks" }))).toBe("not_found");
  });
});

describe("get_next", () => {
  it("prefers active columns by position, then backlog columns, by sort key", () => {
    const { add, services, project, workspace } = setup();
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [
        { key: "backlog", label: "Backlog", kind: "backlog", isDefault: true },
        { key: "planned", label: "Planned", kind: "backlog" },
        { key: "doing", label: "Doing", kind: "active" },
        { key: "urgent", label: "Urgent", kind: "active" },
        { key: "review", label: "Review", kind: "review" },
        { key: "done", label: "Done", kind: "done" },
      ],
    });
    expect(services.items.next(project.id)).toEqual({ item: null, skippedBlocked: 0, skippedClaimed: 0 });
    add("review-1", { status: "review" });
    add("backlog-1");
    expect(services.items.next(project.id).item?.title).toBe("backlog-1");
    add("planned-1", { status: "planned" });
    add("backlog-0", { placement: { position: "top" } });
    expect(services.items.next(project.id).item?.title).toBe("backlog-0");
    add("urgent-1", { status: "urgent", priority: 3 });
    expect(services.items.next(project.id).item?.title).toBe("urgent-1");
    add("doing-1", { status: "doing" });
    expect(services.items.next(project.id).item?.title).toBe("doing-1");
  });

  it("skips blocked items and counts them; priority does not matter", () => {
    const { add, services, project } = setup();
    const blocker = add("blocker", { status: "planned" });
    add("m1", { status: "in_motion", blockedBy: [blocker.id] });
    add("m2", { status: "in_motion", blockedBy: [blocker.id] });
    add("b-low", { priority: 0 });
    add("b-high", { priority: 3 });
    const next = services.items.next(project.id);
    expect(next.item?.title).toBe("b-low");
    expect(next.skippedBlocked).toBe(2);
    services.items.move({ id: blocker.id, status: "done" });
    expect(services.items.next(project.id)).toMatchObject({ item: { title: "m1" }, skippedBlocked: 0 });
  });

  it("keeps to one milestone, or to items without one; an unknown milestone finds nothing", () => {
    const { add, services, project } = setup();
    const blocker = add("blocker", { status: "planned" });
    add("v1-blocked", { status: "in_motion", milestone: "v1", blockedBy: [blocker.id] });
    add("v2-first", { status: "in_motion", milestone: "v2" });
    add("v1-backlog", { milestone: "v1" });
    expect(services.items.next(project.id).item?.title).toBe("v2-first");
    expect(services.items.next(project.id, { milestone: "v1" })).toMatchObject({ item: { title: "v1-backlog" }, skippedBlocked: 1 });
    expect(services.items.next(project.id, { milestone: "v2" })).toMatchObject({ item: { title: "v2-first" }, skippedBlocked: 0 });
    expect(services.items.next(project.id, { milestone: null })).toMatchObject({ item: { title: "blocker" }, skippedBlocked: 0 });
    expect(services.items.next(project.id, { milestone: "nope" })).toEqual({ item: null, skippedBlocked: 0, skippedClaimed: 0 });
    expect(services.items.next(project.id, {})).toEqual(services.items.next(project.id));
    expect(codeOf(() => services.items.next(project.id, { milestone: " " }))).toBe("invalid_argument");
  });

  it("returns the item with refs and blockers, or null with the skipped count", () => {
    const { add, services, project } = setup();
    const blocker = add("blocker", { status: "to_test" });
    add("only", { status: "in_motion", blockedBy: [blocker.id] });
    expect(services.items.next(project.id)).toEqual({ item: null, skippedBlocked: 1, skippedClaimed: 0 });
    const blocker2 = add("b2", { status: "done" });
    const x = add("x", { refs: [{ type: "url", target: "https://plan.dev" }], blockedBy: [blocker2.id] });
    const next = services.items.next(project.id);
    expect(next.item?.id).toBe(x.id);
    expect(next.item?.refs).toHaveLength(1);
    expect(next.item?.links.blockedBy).toEqual([expect.objectContaining({ id: blocker2.id, done: true })]);
  });
});
