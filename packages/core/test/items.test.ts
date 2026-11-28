import { describe, expect, it } from "vitest";
import { generateKeyBetween } from "fractional-indexing";
import { codeOf, errorOf, mkdirs, setup } from "./helpers.js";

describe("items: create", () => {
  it("creates in the default column at the bottom with defaults", () => {
    const { add, titles, events, project } = setup();
    const a = add("a");
    add("b");
    expect(a).toMatchObject({ status: "backlog", priority: 0, tags: [], details: null, milestone: null, revision: 1, completedAt: null, blocked: false });
    expect(a.id).toHaveLength(10);
    expect(titles("backlog")).toEqual(["a", "b"]);
    expect(events[0]).toMatchObject({ type: "item.created", projectId: project.id, id: a.id, revision: 1 });
  });

  it("honors placement on create", () => {
    const { add, titles } = setup();
    const a = add("a");
    add("top", { placement: { position: "top" } });
    add("after-a", { placement: { after: a.id } });
    add("before-a", { placement: { before: a.id } });
    expect(titles("backlog")).toEqual(["top", "before-a", "a", "after-a"]);
  });

  it("creating directly in done sets completed_at", () => {
    const { add } = setup();
    expect(add("d", { status: "done" }).completedAt).not.toBeNull();
  });

  it("rejects unknown statuses and bad fields", () => {
    const { add } = setup();
    expect(codeOf(() => add("x", { status: "nope" }))).toBe("invalid_argument");
    expect(codeOf(() => add(""))).toBe("invalid_argument");
    expect(codeOf(() => add("x", { priority: 4 }))).toBe("invalid_argument");
  });

  it("creates refs and blockers atomically", () => {
    const { add, services, events } = setup();
    const blocker = add("blocker");
    const item = add("x", { refs: [{ type: "url", target: "https://example.com/spec" }], blockedBy: [blocker.id] });
    expect(item.refs).toHaveLength(1);
    expect(item.blocked).toBe(true);
    expect(item.links.blockedBy.map((l) => l.id)).toEqual([blocker.id]);
    expect(events.map((e) => e.type)).toEqual(["item.created", "item.created", "ref.added", "link.added"]);
    expect(codeOf(() => add("bad", { refs: [{ type: "url", target: "not a url" }] }))).toBe("invalid_argument");
    expect(codeOf(() => add("bad", { blockedBy: ["missing000"] }))).toBe("not_found");
    expect(services.items.list({ q: "bad" })).toEqual([]);
  });

  it("createMany is all or nothing and appends in order", () => {
    const { services, project, titles, events } = setup();
    const made = services.items.createMany({ projectId: project.id, items: [{ title: "one" }, { title: "two" }, { title: "three", status: "planned" }] });
    expect(made.map((i) => i.title)).toEqual(["one", "two", "three"]);
    expect(titles("backlog")).toEqual(["one", "two"]);
    expect(events.filter((e) => e.type === "item.created")).toHaveLength(3);
    events.length = 0;
    expect(codeOf(() => services.items.createMany({ projectId: project.id, items: [{ title: "ok" }, { title: "bad", status: "nope" }] }))).toBe(
      "invalid_argument",
    );
    expect(titles("backlog")).toEqual(["one", "two"]);
    expect(events).toEqual([]);
  });
});

describe("items: ordering", () => {
  it("rejects more than one placement argument", () => {
    const { add, services } = setup();
    const a = add("a");
    const b = add("b");
    expect(codeOf(() => services.items.move({ id: b.id, placement: { position: "top", after: a.id } }))).toBe("invalid_argument");
    expect(codeOf(() => add("c", { placement: { after: a.id, before: a.id } }))).toBe("invalid_argument");
  });

  it("rejects anchors outside the destination column or project", () => {
    const { add, services, root } = setup();
    const a = add("a");
    const p = add("p", { status: "planned" });
    const other = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    const foreign = services.items.create({ projectId: other.id, title: "f" });
    expect(codeOf(() => services.items.move({ id: a.id, status: "in_motion", placement: { after: p.id } }))).toBe("invalid_anchor");
    expect(codeOf(() => services.items.move({ id: a.id, placement: { before: foreign.id } }))).toBe("invalid_anchor");
    expect(codeOf(() => services.items.move({ id: a.id, placement: { after: "nonexist00" } }))).toBe("invalid_anchor");
    expect(codeOf(() => services.items.move({ id: a.id, placement: { after: a.id } }))).toBe("invalid_anchor");
  });

  it("reorders within a column with top, bottom, after, before", () => {
    const { add, services, titles } = setup();
    const [a, b, c] = [add("a"), add("b"), add("c")];
    services.items.move({ id: c.id, placement: { position: "top" } });
    expect(titles("backlog")).toEqual(["c", "a", "b"]);
    services.items.move({ id: c.id, placement: { position: "bottom" } });
    expect(titles("backlog")).toEqual(["a", "b", "c"]);
    services.items.move({ id: a.id, placement: { after: b.id } });
    expect(titles("backlog")).toEqual(["b", "a", "c"]);
    services.items.move({ id: c.id, placement: { before: b.id } });
    expect(titles("backlog")).toEqual(["c", "b", "a"]);
    services.items.move({ id: b.id, placement: { after: a.id } });
    expect(titles("backlog")).toEqual(["c", "a", "b"]);
  });

  it("a status change without placement lands at the bottom", () => {
    const { add, services, titles } = setup();
    add("m1", { status: "in_motion" });
    const x = add("x");
    services.items.move({ id: x.id, status: "in_motion" });
    expect(titles("in_motion")).toEqual(["m1", "x"]);
  });

  it("a status change honors placement in the destination", () => {
    const { add, services, titles } = setup();
    const m1 = add("m1", { status: "in_motion" });
    add("m2", { status: "in_motion" });
    const x = add("x");
    services.items.move({ id: x.id, status: "in_motion", placement: { after: m1.id } });
    expect(titles("in_motion")).toEqual(["m1", "x", "m2"]);
  });

  it("same status without placement is a no-op", () => {
    const { add, services, events } = setup();
    const a = add("a");
    events.length = 0;
    const moved = services.items.move({ id: a.id, status: "backlog" });
    expect(moved.sortKey).toBe(a.sortKey);
    expect(moved.revision).toBe(1);
    expect(events).toEqual([]);
  });

  it("matches an array model over many random moves", () => {
    const { add, services, titles } = setup();
    const model = Array.from({ length: 10 }, (_, i) => add(`i${i}`)).map((i) => ({ id: i.id, title: i.title }));
    let seed = 42;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    for (let n = 0; n < 200; n++) {
      const [moving] = model.splice(rand(model.length), 1) as [{ id: string; title: string }];
      const mode = rand(4);
      if (mode === 0) {
        services.items.move({ id: moving.id, placement: { position: "top" } });
        model.unshift(moving);
      } else if (mode === 1) {
        services.items.move({ id: moving.id, placement: { position: "bottom" } });
        model.push(moving);
      } else {
        const at = rand(model.length);
        const anchor = model[at]!;
        services.items.move({ id: moving.id, placement: mode === 2 ? { after: anchor.id } : { before: anchor.id } });
        model.splice(mode === 2 ? at + 1 : at, 0, moving);
      }
    }
    expect(titles("backlog")).toEqual(model.map((m) => m.title));
  });

  it("retries once with a fresh key on a unique sort_key collision", () => {
    let collide: string | null = null;
    const ctx = setup({
      generateKey: (a, b) => {
        if (collide) {
          const k = collide;
          collide = null;
          return k;
        }
        return generateKeyBetween(a, b);
      },
    });
    const a = ctx.add("a");
    collide = a.sortKey;
    const b = ctx.add("b");
    expect(b.sortKey).not.toBe(a.sortKey);
    expect(ctx.titles("backlog")).toEqual(["a", "b"]);
    const c = ctx.add("c", { status: "planned" });
    collide = b.sortKey;
    ctx.services.items.move({ id: c.id, status: "backlog" });
    expect(ctx.titles("backlog")).toEqual(["a", "b", "c"]);
  });

  it("gives up after one retry", () => {
    let forced: string | null = null;
    const ctx = setup({ generateKey: (a, b) => forced ?? generateKeyBetween(a, b) });
    const a = ctx.add("a");
    forced = a.sortKey;
    expect(() => ctx.add("b")).toThrow(/UNIQUE constraint failed/);
  });
});

describe("items: completion", () => {
  it("sets on entering done, preserves between done columns, clears on leaving", () => {
    const { services, workspace, add } = setup();
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [
        { key: "backlog", label: "Backlog", kind: "backlog", isDefault: true },
        { key: "done", label: "Done", kind: "done" },
        { key: "archived", label: "Archived", kind: "done" },
      ],
    });
    const x = add("x");
    const done = services.items.move({ id: x.id, status: "done" });
    expect(done.completedAt).not.toBeNull();
    const archived = services.items.move({ id: x.id, status: "archived" });
    expect(archived.completedAt).toBe(done.completedAt);
    const reordered = services.items.move({ id: x.id, placement: { position: "top" } });
    expect(reordered.completedAt).toBe(done.completedAt);
    expect(services.items.move({ id: x.id, status: "backlog" }).completedAt).toBeNull();
  });
});

describe("items: update, conflict, remove", () => {
  it("updates fields, null clears, omitted leaves, revision increments", () => {
    const { add, services, events } = setup();
    const a = add("a", { details: "d", milestone: "v1", tags: ["x"], priority: 2 });
    events.length = 0;
    const u = services.items.update({ id: a.id, title: "A", details: null, tags: ["y", "z"] });
    expect(u).toMatchObject({ title: "A", details: null, milestone: "v1", tags: ["y", "z"], priority: 2, revision: 2 });
    expect(services.items.update({ id: a.id, milestone: null }).milestone).toBeNull();
    expect(events.map((e) => [e.type, e.revision])).toEqual([
      ["item.updated", 2],
      ["item.updated", 3],
    ]);
    expect(services.items.update({ id: a.id }).revision).toBe(3);
  });

  it("returns conflict with the current item on a stale expected revision", () => {
    const { add, services } = setup();
    const a = add("a");
    services.items.update({ id: a.id, title: "changed", expectedRevision: 1 });
    const err = errorOf(() => services.items.update({ id: a.id, title: "mine", expectedRevision: 1 }));
    expect(err.code).toBe("conflict");
    expect(err.data).toMatchObject({ item: { id: a.id, title: "changed", revision: 2 } });
    expect(codeOf(() => services.items.move({ id: a.id, status: "done", expectedRevision: 1 }))).toBe("conflict");
    expect(services.items.move({ id: a.id, status: "done", expectedRevision: 2 }).revision).toBe(3);
  });

  it("removes with refs and links in both directions", () => {
    const { add, services, store, events } = setup();
    const a = add("a");
    const b = add("b", { blockedBy: [a.id], refs: [{ type: "commit", target: "abc1234" }] });
    const c = add("c");
    services.links.add({ fromId: b.id, toId: c.id, kind: "blocks" });
    services.items.remove(b.id);
    expect(codeOf(() => services.items.get(b.id))).toBe("not_found");
    expect((store.db.prepare("SELECT count(*) AS n FROM item_links").get() as { n: number }).n).toBe(0);
    expect((store.db.prepare("SELECT count(*) AS n FROM refs").get() as { n: number }).n).toBe(0);
    expect(services.items.get(c.id).blocked).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "item.deleted", id: b.id });
  });
});

describe("items: list and board", () => {
  it("filters by project, workspace, status, milestone, tag and q; hides done by default", () => {
    const { add, services, project, workspace, root } = setup();
    add("Fix login bug", { tags: ["auth"], milestone: "v1" });
    add("Write docs", { details: "Mention the LOGIN flow", status: "planned" });
    add("Shipped thing", { status: "done", tags: ["auth"] });
    add("100% done_ish");
    const lib = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    services.items.create({ projectId: lib.id, title: "lib login" });
    const t = (input: Parameters<typeof services.items.list>[0]) => services.items.list(input).map((i) => i.title).sort();
    expect(t({ projectId: project.id })).toEqual(["100% done_ish", "Fix login bug", "Write docs"]);
    expect(t({ workspaceId: workspace.id, q: "login" })).toEqual(["Fix login bug", "Write docs", "lib login"]);
    expect(t({ q: "LOGIN", projectId: project.id })).toEqual(["Fix login bug", "Write docs"]);
    expect(t({ q: "%" })).toEqual(["100% done_ish"]);
    expect(t({ q: "e_i" })).toEqual(["100% done_ish"]);
    expect(t({ tag: "auth" })).toEqual(["Fix login bug"]);
    expect(t({ tag: "auth", includeDone: true })).toEqual(["Fix login bug", "Shipped thing"]);
    expect(t({ status: "done" })).toEqual(["Shipped thing"]);
    expect(t({ milestone: "v1" })).toEqual(["Fix login bug"]);
    expect(services.items.list({ limit: 2 })).toHaveLength(2);
    expect(codeOf(() => services.items.list({ limit: 1001 }))).toBe("invalid_argument");
  });

  it("board returns columns in order with summaries, blocked flags and ref counts; done hidden unless asked", () => {
    const { add, services, project } = setup();
    const a = add("a", { refs: [{ type: "url", target: "https://x.dev" }, { type: "pr", target: "#12" }] });
    add("b", { blockedBy: [a.id], priority: 3, tags: ["t"] });
    add("d", { status: "done" });
    const board = services.items.board({ projectId: project.id });
    expect(board.columns.map((c) => c.key)).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
    expect(board.columns[0]!.items).toEqual([
      expect.objectContaining({ title: "a", refCount: 2, blocked: false }),
      expect.objectContaining({ title: "b", refCount: 0, blocked: true, priority: 3, tags: ["t"] }),
    ]);
    expect(board.columns[4]).toMatchObject({ count: 1, items: [] });
    expect(services.items.board({ projectId: project.id, includeDone: true }).columns[4]!.items).toHaveLength(1);
  });

  it("board lists each item's open blockers with titles; done blockers drop out", () => {
    const { add, services, project } = setup();
    const a = add("a");
    const c = add("c", { status: "planned" });
    const finished = add("finished", { status: "done" });
    add("b", { blockedBy: [a.id, c.id, finished.id] });
    const card = (title: string) => services.items.board({ projectId: project.id }).columns.flatMap((col) => col.items).find((i) => i.title === title)!;
    expect(card("b")).toMatchObject({ blocked: true, blockedBy: [{ id: a.id, title: "a" }, { id: c.id, title: "c" }] });
    expect(card("a")).toMatchObject({ blocked: false, blockedBy: [] });
    services.items.move({ id: a.id, status: "done" });
    services.items.update({ id: c.id, title: "c renamed" });
    expect(card("b").blockedBy).toEqual([{ id: c.id, title: "c renamed" }]);
    services.items.move({ id: c.id, status: "done" });
    expect(card("b")).toMatchObject({ blocked: false, blockedBy: [] });
  });
});
