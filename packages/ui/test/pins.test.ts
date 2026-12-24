import { describe, expect, it } from "vitest";
import type { Overview } from "../src/api";
import { pinList, pinWork, withPin } from "../src/pins";

const project = (id: string, pinned: number | null, more: object = {}) => ({ id, name: id, key: id.toUpperCase(), pinned, archived: false, workspaceId: "w1", counts: { active: 0 }, openIssues: 0, ...more });
const overview = {
  workspaces: [
    { id: "w1", name: "one", projects: [project("a", 2), project("b", null), project("old", 4, { archived: true })] },
    { id: "w2", name: "two", projects: [project("c", 1, { workspaceId: "w2", counts: { active: 2 }, openIssues: 1 }), project("d", 3, { workspaceId: "w2" })] },
  ],
} as unknown as Overview;
const ids = (o: Overview) => pinList(o).map((p) => p.id);

describe("pins", () => {
  it("lists every workspace's in the user's order, without archived ones", () => {
    expect(ids(overview)).toEqual(["c", "a", "d"]);
    expect(pinList(overview)[0]).toEqual({ id: "c", name: "c", key: "C", workspace: "two", inMotion: 2, openIssues: 1 });
    expect(pinList(undefined)).toEqual([]);
  });

  it("shows a change as the server will make it", () => {
    expect(ids(withPin(overview, "b", true))).toEqual(["c", "a", "d", "b"]);
    expect(ids(withPin(overview, "c", true))).toEqual(["c", "a", "d"]);
    expect(ids(withPin(overview, "c", 3))).toEqual(["a", "d", "c"]);
    expect(ids(withPin(overview, "d", 1))).toEqual(["d", "c", "a"]);
    expect(ids(withPin(overview, "a", 99))).toEqual(["c", "d", "a"]);
    const without = withPin(overview, "a", false);
    expect(ids(without)).toEqual(["c", "d"]);
    expect(without.workspaces.flatMap((w) => w.projects).map((p) => p.pinned)).toEqual([null, null, 4, 1, 2]);
  });

  it("says what is in motion and what is open", () => {
    const pin = pinList(overview)[0]!;
    expect(pinWork(pin)).toBe("2 in motion, 1 open issue");
    expect(pinWork({ ...pin, inMotion: 0, openIssues: 3 })).toBe("3 open issues");
    expect(pinWork({ ...pin, inMotion: 0, openIssues: 0 })).toBe("");
  });
});
