import { describe, expect, it } from "vitest";
import type { Board, BoardColumn, ItemSummary, StatusKind } from "../src/api";
import { blockerKeys, cardCounts, filterColumns, movedOn, moveBack, moveCard, patchCard, placementAt, placeOf, roadmap, sortRows } from "../src/board";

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

function board(): Board {
  return {
    project: { id: "p", milestones: ["v1", "v2"] } as Board["project"],
    columns: [
      column("backlog", "backlog", 0, [card("a", { milestone: "v2" }), card("b", { milestone: "v1", blocked: true })]),
      column("doing", "active", 1, [card("c", { milestone: "v1" })]),
      column("review", "review", 2, [card("d", { blocked: true })]),
      column("done", "done", 3, [card("e", { milestone: "v1" }), card("f", { milestone: "v0" })]),
    ],
  };
}

const ids = (b: Board, key: string) => b.columns.find((c) => c.key === key)!.items.map((i) => i.id);

describe("placementAt", () => {
  it("anchors to the neighbour, or the bottom of an empty column", () => {
    expect(placementAt([], 0)).toEqual({ position: "bottom" });
    expect(placementAt(["x", "y"], 0)).toEqual({ before: "x" });
    expect(placementAt(["x", "y"], 1)).toEqual({ after: "x" });
    expect(placementAt(["x", "y"], 5)).toEqual({ after: "y" });
  });
});

describe("moveCard", () => {
  it("moves between columns at the anchor and keeps counts right", () => {
    const next = moveCard(board(), "a", "doing", { before: "c" });
    expect(ids(next, "backlog")).toEqual(["b"]);
    expect(ids(next, "doing")).toEqual(["a", "c"]);
    expect(next.columns.map((c) => c.count)).toEqual([1, 2, 1, 2]);
    expect(next.columns[1]!.items[0]!.status).toBe("doing");
  });

  it("reorders within a column and lands at the bottom without placement", () => {
    expect(ids(moveCard(board(), "b", "backlog", { position: "top" }), "backlog")).toEqual(["b", "a"]);
    expect(ids(moveCard(board(), "a", "backlog", { after: "b" }), "backlog")).toEqual(["b", "a"]);
    expect(ids(moveCard(board(), "c", "backlog", {}), "backlog")).toEqual(["a", "b", "c"]);
  });
});

describe("cardCounts", () => {
  it("counts active and review items, open items, and blocked items that are not done", () => {
    expect(cardCounts(board())).toEqual({ active: 2, open: 4, blocked: 2 });
    expect(cardCounts(undefined)).toEqual({ active: 0, open: 0, blocked: 0 });
  });
});

describe("roadmap", () => {
  it("groups by milestone order with unknown milestones next and unscheduled last, done first within", () => {
    const sections = roadmap(board(), ["v1", "v2"]);
    expect(sections.map((s) => [s.milestone, s.rows.map((r) => r.item.id), s.done])).toEqual([
      ["v1", ["e", "c", "b"], 1],
      ["v2", ["a"], 0],
      ["v0", ["f"], 1],
      [null, ["d"], 0],
    ]);
  });
});

describe("filterColumns", () => {
  const shown = (b: Board, filter: Parameters<typeof filterColumns>[1]) => filterColumns(b, filter).map((c) => [c.key, c.items.map((i) => i.id), c.count]);

  it("keeps every lane, with only the matching items counted", () => {
    const b = board();
    b.columns[0]!.items[0] = { ...b.columns[0]!.items[0]!, key: "SLT-7", title: "Write docs", tags: ["release"] };
    expect(shown(b, { query: "slt-7", blocked: false, milestone: undefined })).toEqual([
      ["backlog", ["a"], 1],
      ["doing", [], 0],
      ["review", [], 0],
      ["done", [], 0],
    ]);
    expect(shown(b, { query: "RELEASE", blocked: false, milestone: undefined })[0]).toEqual(["backlog", ["a"], 1]);
  });

  it("narrows to blocked items and to a milestone, null meaning none", () => {
    expect(shown(board(), { query: "", blocked: true, milestone: undefined }).flatMap((c) => c[1])).toEqual(["b", "d"]);
    expect(shown(board(), { query: "", blocked: false, milestone: "v1" }).flatMap((c) => c[1])).toEqual(["b", "c", "e"]);
    expect(shown(board(), { query: "", blocked: false, milestone: null }).flatMap((c) => c[1])).toEqual(["d"]);
  });
});

describe("sortRows", () => {
  const rows = (b: Board) => b.columns.flatMap((column) => column.items.map((item) => ({ item, column })));
  const keyed = () => {
    const b = board();
    let n = 10;
    for (const col of b.columns) col.items = col.items.map((i) => ({ ...i, key: `P-${n--}` }));
    return b;
  };

  it("sorts by key number, status order and priority, high first", () => {
    const b = keyed();
    expect(sortRows(b, rows(b), [0, 1], blockerKeys(b)).map((r) => r.item.id)).toEqual(["f", "e", "d", "c", "b", "a"]);
    expect(sortRows(b, rows(b), [2, -1], blockerKeys(b)).map((r) => r.item.id)).toEqual(["f", "e", "d", "c", "b", "a"]);
    b.columns[2]!.items[0]!.priority = 3;
    expect(sortRows(b, rows(b), [3, 1], blockerKeys(b))[0]!.item.id).toBe("d");
  });

  it("sorts milestones in the project's order, none last, and blocked items by their blocker", () => {
    const b = keyed();
    expect(sortRows(b, rows(b), [4, 1], blockerKeys(b)).map((r) => r.item.milestone)).toEqual(["v1", "v1", "v1", "v2", "v0", null]);
    b.columns[0]!.items[1]!.blockedBy = [{ id: "c", title: "c" }];
    expect(sortRows(b, rows(b), [6, 1], blockerKeys(b))[0]!.item.id).toBe("b");
  });
});

describe("putting a card back", () => {
  it("goes under the nearest card that was above it and still is there, else to the top", () => {
    const before = board();
    const place = placeOf(before, "b")!;
    expect(place).toEqual({ status: "backlog", above: ["a"] });
    const moved = moveCard(before, "b", "doing", { position: "bottom" });
    expect(moveBack(moved, place)).toEqual({ status: "backlog", after: "a" });
    expect(moveBack(moveCard(moved, "a", "doing", { position: "bottom" }), place)).toEqual({ status: "backlog", position: "top" });
    expect(moveBack(moved, placeOf(before, "a")!)).toEqual({ status: "backlog", position: "top" });
    const { status, ...placement } = moveBack(moved, place);
    expect(moveCard(moved, "b", status, placement).columns[0]!.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(placeOf(before, "gone")).toBeNull();
  });

  it("knows a card that moved on from a board read before the move", () => {
    const move = { to: "doing", revision: 2 };
    const at = (status: string, revision: number) => patchCard(moveCard(board(), "a", status, { position: "bottom" }), "a", { revision });
    expect(movedOn(at("doing", 2), "a", move)).toBe(false);
    expect(movedOn(at("doing", 5), "a", move)).toBe(false);
    expect(movedOn(at("backlog", 1), "a", move)).toBe(false);
    expect(movedOn(at("backlog", 3), "a", move)).toBe(true);
    expect(movedOn(board(), "gone", move)).toBe(true);
  });
});
