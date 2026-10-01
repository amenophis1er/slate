import { describe, expect, it } from "vitest";
import { codeOf, errorOf, mkdirs, setup } from "./helpers.js";

const simple = [
  { key: "todo", label: "Todo", kind: "backlog" as const, isDefault: true },
  { key: "doing", label: "Doing", kind: "active" as const },
  { key: "shipped", label: "Shipped", kind: "done" as const },
];

describe("statuses", () => {
  it("validates the list", () => {
    const { services, workspace } = setup();
    const scope = { type: "workspace" as const, id: workspace.id };
    expect(codeOf(() => services.statuses.setForScope({ scope, statuses: [] }))).toBe("invalid_argument");
    expect(codeOf(() => services.statuses.setForScope({ scope, statuses: [simple[0]!, { ...simple[0]!, isDefault: false }] }))).toBe(
      "invalid_argument",
    );
    expect(codeOf(() => services.statuses.setForScope({ scope, statuses: [{ ...simple[0]!, isDefault: false }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.statuses.setForScope({ scope, statuses: [simple[0]!, { ...simple[1]!, isDefault: true }] }))).toBe(
      "invalid_argument",
    );
    expect(
      codeOf(() => services.statuses.setForScope({ scope, statuses: [{ ...simple[0]!, position: 1 }, { ...simple[1]!, position: 1 }] })),
    ).toBe("invalid_argument");
    expect(codeOf(() => services.statuses.setForScope({ scope, statuses: [{ ...simple[0]!, key: "Bad Key" }] }))).toBe("invalid_argument");
  });

  it("uses explicit positions for order and allows repeated kinds and no done kind", () => {
    const { services, workspace } = setup();
    const result = services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [
        { key: "b", label: "B", kind: "active", position: 20 },
        { key: "a", label: "A", kind: "active", position: 10, isDefault: true },
      ],
      remap: { backlog: "a" },
    });
    expect(result.map((s) => s.key)).toEqual(["a", "b"]);
  });

  it("fails with status_in_use listing stranded keys and counts", () => {
    const { services, workspace, add } = setup();
    add("a");
    add("b");
    add("c", { status: "in_motion" });
    const err = errorOf(() => services.statuses.setForScope({ scope: { type: "workspace", id: workspace.id }, statuses: simple }));
    expect(err.code).toBe("status_in_use");
    expect(err.data).toEqual({ stranded: expect.arrayContaining([{ key: "backlog", count: 2 }, { key: "in_motion", count: 1 }]) });
    expect(services.statuses.forWorkspace(workspace.id)).toHaveLength(5);
  });

  it("rejects a remap target outside the new list", () => {
    const { services, workspace, add } = setup();
    add("a");
    expect(
      codeOf(() => services.statuses.setForScope({ scope: { type: "workspace", id: workspace.id }, statuses: simple, remap: { backlog: "nope" } })),
    ).toBe("invalid_argument");
  });

  it("remaps to the bottom of the target column keeping relative order, with completion", () => {
    const { services, workspace, project, add, titles, events } = setup();
    add("p1", { status: "planned" });
    add("b1");
    add("b2");
    add("m1", { status: "in_motion" });
    add("d1", { status: "done" });
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [{ key: "backlog", label: "Backlog", kind: "backlog", isDefault: true }, simple[1]!, simple[2]!],
      remap: { planned: "backlog", in_motion: "doing", done: "shipped", to_test: "doing" },
    });
    expect(titles("backlog")).toEqual(["b1", "b2", "p1"]);
    expect(titles("doing")).toEqual(["m1"]);
    expect(titles("shipped")).toEqual(["d1"]);
    const shipped = services.items.list({ projectId: project.id, status: "shipped" })[0]!;
    expect(shipped.completedAt).not.toBeNull();
    const moved = events.filter((e) => e.type === "item.moved");
    expect(moved).toHaveLength(3);
    expect(events.at(-1)).toMatchObject({ type: "statuses.changed", workspaceId: workspace.id, id: workspace.id });
  });

  it("orders items merged from several old columns by old column position then sort key", () => {
    const { services, workspace, add, titles } = setup();
    add("m1", { status: "in_motion" });
    add("t1", { status: "to_test" });
    add("p1", { status: "planned" });
    add("m2", { status: "in_motion" });
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [{ key: "backlog", label: "Backlog", kind: "backlog", isDefault: true }],
      remap: { planned: "backlog", in_motion: "backlog", to_test: "backlog" },
    });
    expect(titles("backlog")).toEqual(["p1", "m1", "m2", "t1"]);
  });

  it("moving out of done clears completed_at", () => {
    const { services, workspace, add } = setup();
    const d = add("d", { status: "done" });
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [{ key: "backlog", label: "Backlog", kind: "backlog", isDefault: true }],
      remap: { done: "backlog" },
    });
    expect(services.items.get(d.id)).toMatchObject({ status: "backlog", completedAt: null, revision: 2 });
  });

  it("keeps completed_at consistent when a kept key changes kind", () => {
    const { services, workspace, add } = setup();
    const d = add("d", { status: "done" });
    const b = add("b");
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [
        { key: "backlog", label: "Backlog", kind: "done", isDefault: true },
        { key: "done", label: "Done", kind: "active" },
      ],
    });
    expect(services.items.get(d.id).completedAt).toBeNull();
    expect(services.items.get(b.id).completedAt).not.toBeNull();
  });

  it("project override applies only to that project; workspace changes skip overriding projects", () => {
    const { services, workspace, project, root, add } = setup();
    const other = services.projects.create({ name: "lib", path: mkdirs(root, "lib") });
    add("a");
    const own = services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: simple, remap: { backlog: "todo" } });
    expect(own.map((s) => s.key)).toEqual(["todo", "doing", "shipped"]);
    expect(services.projects.get(project.id).inheritsStatuses).toBe(false);
    expect(services.statuses.forProject(other.id)).toHaveLength(5);
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [{ key: "inbox", label: "Inbox", kind: "backlog", isDefault: true }],
    });
    expect(services.statuses.forProject(project.id).map((s) => s.key)).toEqual(["todo", "doing", "shipped"]);
    expect(services.statuses.forProject(other.id).map((s) => s.key)).toEqual(["inbox"]);
  });

  it("an empty project list means inherit, with remap checked against the workspace list", () => {
    const { services, project, add } = setup();
    services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: simple });
    add("t");
    const err = errorOf(() => services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [] }));
    expect(err.code).toBe("status_in_use");
    const inherited = services.statuses.setForScope({ scope: { type: "project", id: project.id }, statuses: [], remap: { todo: "planned" } });
    expect(inherited.map((s) => s.key)).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
    expect(services.projects.get(project.id).inheritsStatuses).toBe(true);
    expect(services.items.list({ projectId: project.id })[0]!.status).toBe("planned");
  });

  it("new items land in the default status", () => {
    const { services, workspace, add } = setup();
    services.statuses.setForScope({
      scope: { type: "workspace", id: workspace.id },
      statuses: [
        { key: "backlog", label: "Backlog", kind: "backlog" },
        { key: "inbox", label: "Inbox", kind: "backlog", isDefault: true },
      ],
    });
    expect(add("x").status).toBe("inbox");
  });
});
