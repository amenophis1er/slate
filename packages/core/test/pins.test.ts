import path from "node:path";
import { describe, expect, it } from "vitest";
import { mkdirs, setup, tempDir } from "./helpers.js";

/** Four projects, a to d, over two workspaces, and the list as it is shown. */
function many() {
  const s = setup();
  const { services } = s;
  const roots = [s.root, tempDir()];
  const second = services.workspaces.create({ name: "second", rootPath: roots[1]! });
  const make = (name: string, w: 0 | 1) => {
    mkdirs(roots[w]!, name);
    return services.projects.create({ name, path: path.join(roots[w]!, name) }).id;
  };
  const ids = { a: make("a", 0), b: make("b", 1), c: make("c", 0), d: make("d", 1) };
  const pin = (name: keyof typeof ids, pinned: boolean | number) => services.projects.update({ id: ids[name], pinned }).pinned;
  const shown = () => services.projects.list({ pinned: true }).map((p) => `${p.name}${p.pinned}`);
  return { ...s, second, ids, pin, shown };
}

describe("pinned projects", () => {
  it("are one list across workspaces, in the user's order", () => {
    const { pin, shown, services } = many();
    expect(shown()).toEqual([]);
    expect([pin("c", true), pin("b", true), pin("a", true)]).toEqual([1, 2, 3]);
    expect(shown()).toEqual(["c1", "b2", "a3"]);
    // Pinned again, it stays where it is.
    expect(pin("c", true)).toBe(1);
    expect(pin("a", 1)).toBe(1);
    expect(shown()).toEqual(["a1", "c2", "b3"]);
    expect(pin("a", 2)).toBe(2);
    expect(pin("d", 99)).toBe(4);
    expect(shown()).toEqual(["c1", "a2", "b3", "d4"]);
    expect(pin("a", false)).toBeNull();
    expect(shown()).toEqual(["c1", "b2", "d3"]);
    expect(services.projects.list({ pinned: false }).map((p) => p.name)).toContain("a");
  });

  it("leave the list when archived or deleted, and an archived one comes back at the end", () => {
    const { pin, shown, services, ids, second } = many();
    for (const name of ["a", "b", "c", "d"] as const) pin(name, true);
    services.projects.archive({ id: ids.a, archived: true });
    expect(shown()).toEqual(["b1", "c2", "d3"]);
    // Pinning goes after the shown ones, not after the archived one.
    pin("d", false);
    expect(pin("d", true)).toBe(3);
    services.projects.archive({ id: ids.a, archived: false });
    expect(shown()).toEqual(["b1", "c2", "d3", "a4"]);
    services.projects.remove(ids.c);
    expect(shown()).toEqual(["b1", "d2", "a3"]);
    services.workspaces.remove(second.id);
    expect(shown()).toEqual(["a1"]);
  });

  it("send an event when something changed, and leave the project's last change alone", () => {
    const { pin, services, ids } = many();
    const before = services.projects.get(ids.a).updatedAt;
    const seen: string[] = [];
    services.events.subscribe((e) => seen.push(`${e.type} ${e.id}`));
    pin("a", true);
    pin("a", true);
    pin("a", 1);
    pin("a", 7);
    pin("b", false);
    expect(seen).toEqual([`project.updated ${ids.a}`]);
    expect(services.projects.get(ids.a).updatedAt).toBe(before);
  });

  it("refuse what is no place in the list, and change nothing then", () => {
    const { services, ids } = many();
    for (const pinned of [0, -1, 1.5, "1", null]) {
      expect(() => services.projects.update({ id: ids.a, name: "renamed", pinned: pinned as number })).toThrow(/pinned/);
    }
    expect(services.projects.get(ids.a)).toMatchObject({ name: "a", pinned: null });
  });

  it("the overview has each project's place and open issues", () => {
    const { services, pin, ids } = many();
    pin("b", true);
    const filed = services.issues.file({ projectId: ids.b, title: "broken", reporter: "check" });
    services.issues.file({ projectId: ids.b, title: "slow", reporter: "check" });
    const b = () => services.overview().workspaces.flatMap((w) => w.projects).find((p) => p.id === ids.b);
    expect(b()).toMatchObject({ pinned: 1, openIssues: 2 });
    services.issues.triage({ id: filed.id, action: "dismiss" });
    expect(b()).toMatchObject({ openIssues: 1 });
  });
});
