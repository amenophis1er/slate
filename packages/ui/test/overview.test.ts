import { describe, expect, it } from "vitest";
import type { Board, BoardColumn, ItemSummary, StatusKind } from "../src/api";
import { percent, summarize } from "../src/overview";

const card = (id: string, extra: Partial<ItemSummary> = {}): ItemSummary => ({
  id,
  key: null,
  claim: null,
  title: id,
  status: "",
  milestone: null,
  priority: 0,
  tags: [],
  refCount: 0,
  blocked: false,
  blockedBy: [],
  revision: 1,
  ...extra,
});

function column(key: string, kind: StatusKind, position: number, items: ItemSummary[]): BoardColumn {
  return { key, label: key, kind, position, isDefault: position === 0, count: items.length, items: items.map((i) => ({ ...i, status: key })) };
}

function board(milestones = ["v0", "v1", "v2", "v3"]): Board {
  return {
    project: { id: "p", milestones } as Board["project"],
    columns: [
      column("backlog", "backlog", 0, [card("a", { milestone: "v2" }), card("b", { milestone: "v1", blocked: true })]),
      column("doing", "active", 1, [card("c", { milestone: "v1" })]),
      column("review", "review", 2, [card("d", { blocked: true }), card("g", { milestone: "v1" })]),
      column("done", "done", 3, [card("e", { milestone: "v0" }), card("f", { milestone: "extra", blocked: true })]),
    ],
  };
}

describe("summarize", () => {
  it("orders milestones as declared, then undeclared ones, then No milestone", () => {
    const s = summarize(board());
    expect(s.milestones.map((m) => m.name)).toEqual(["v0", "v1", "v2", "v3", "extra", null]);
    expect(s.milestones.find((m) => m.name === "v3")!.total).toBe(0);
  });

  it("counts by kind, and blocked only among open items", () => {
    const s = summarize(board());
    expect(s.total).toBe(7);
    expect(s.counts).toEqual({ backlog: 2, active: 1, review: 2, done: 2 });
    expect(s.blocked).toBe(2);
    expect(s.milestones[1]!.counts).toEqual({ backlog: 1, active: 1, review: 1, done: 0 });
  });

  it("lists a milestone's open items review first, then active, then backlog", () => {
    expect(summarize(board()).milestones[1]!.open.map((i) => i.id)).toEqual(["g", "c", "b"]);
  });

  it("is on the first named milestone with open items, skipping finished ones", () => {
    const s = summarize(board());
    expect(s.current?.name).toBe("v1");
    expect(s.following?.name).toBe("v2");
    expect(summarize(board([])).current?.name).toBe("v2");
  });
});

describe("percent", () => {
  it("rounds, and is zero for an empty project", () => {
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBe(0);
  });
});
