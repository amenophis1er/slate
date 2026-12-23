import { describe, expect, it } from "vitest";
import { type Sheet, type SheetCell, type SheetOp, parseSheet } from "../src/index.js";
import { MAX_SHEET_ROWS } from "../src/sheet.js";
import { MAX_SHEET_RUNS, type SheetView, applyWithMoves, movesBetween, renumber } from "../src/sheet-moves.js";
import { codeOf, setup } from "./helpers.js";

const sheet = (rows: SheetCell[][], columns = ["Name", "Price"]): string => JSON.stringify({ columns, rows });
const set = (row: number, value: SheetCell, column = 1): SheetOp => ({ op: "set", row, column, value });

function made(content: string) {
  const { services, project, store } = setup();
  const { artifacts } = services;
  const { id } = artifacts.create({ projectId: project.id, kind: "sheet", title: "Prices", content });
  const now = () => parseSheet(artifacts.get(id).content);
  return {
    id,
    artifacts,
    now,
    item: () => services.items.create({ projectId: project.id, title: "Card" }).id,
    kept: () => (store.db.prepare("SELECT count(*) AS n FROM sheet_changes").get() as { n: number }).n,
    names: () => now().rows.map((r) => r[0]),
    agent: (...ops: SheetOp[]) => artifacts.update({ id, ops, author: "agent" }),
    rewrite: (content: string) => artifacts.update({ id, content, author: "agent" }),
    /** The user's edits, on the revision they saw. */
    user: (madeTo: number, ops: SheetOp[], opIds?: string[]) => artifacts.update({ id, ops, madeTo, opIds, author: "user" }),
  };
}
const ABC = sheet([["a", 1], ["b", 2], ["c", 3]]);

describe("edits of a sheet made to an earlier revision", () => {
  it("go to the row they were made to, wherever ops of others took it since", () => {
    const s = made(ABC);
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    s.agent({ op: "remove_rows", rows: [2] }, { op: "append", rows: [["y"]] });
    s.user(1, [set(2, "B"), { op: "remove_rows", rows: [3] }, { op: "insert", at: 3, rows: [["new", 9]] }]);
    expect(s.now().rows).toEqual([["x", null], ["B", 2], ["new", 9], ["y", null]]);
  });

  it("go to their row among identical ones when ops moved it, and to one an agent has changed", () => {
    const s = made(sheet([["-", 1], ["-", 1], ["-", 1]]));
    s.agent({ op: "insert", at: 2, rows: [["-", 1]] }, set(3, 5, 2));
    s.user(1, [set(2, "mine")]);
    expect(s.now().rows).toEqual([["-", 1], ["-", 1], ["mine", 5], ["-", 1]]);
  });

  it("are refused, with the sheet as it is, when their row is gone, and none of them is made", () => {
    const s = made(ABC);
    s.agent({ op: "remove_rows", rows: [2] });
    expect(codeOf(() => s.user(1, [set(1, "A"), set(2, "B")]))).toBe("conflict");
    // Taken out and put back elsewhere, it is not known to be the same.
    s.agent({ op: "append", rows: [["b", 2]] });
    expect(codeOf(() => s.user(1, [set(2, "B")]))).toBe("conflict");
    expect(s.names()).toEqual(["a", "c", "b"]);
  });

  it("follow columns by ops, and put new rows' cells under the columns they were written for", () => {
    const s = made(ABC);
    s.agent({ op: "add_column", name: "Key", at: 1 }, { op: "rename_column", column: "Price", name: "Cost" });
    s.user(1, [set(1, 10, 2), { op: "append", rows: [["d", 4]] }, { op: "add_column", name: "Note", at: 2 }, set(1, "n", 2), { op: "rename_column", column: 3, name: "Sum" }]);
    expect(s.now().columns.map((c) => c.name)).toEqual(["Key", "Name", "Note", "Sum"]);
    expect(s.now().rows).toEqual([[null, "a", "n", 10], [null, "b", null, 2], [null, "c", null, 3], [null, "d", null, 4]]);

    const gone = made(ABC);
    gone.agent({ op: "remove_column", column: 1 });
    expect(codeOf(() => gone.user(1, [set(1, "A")]))).toBe("conflict");
    expect(codeOf(() => gone.user(1, [{ op: "append", rows: [["d", 4]] }]))).toBe("conflict");
    gone.user(1, [{ op: "append", rows: [[null, 4]] }, set(1, 7, 2), { op: "remove_column", column: 2 }]);
    expect(gone.now().columns).toEqual([]);
    expect(codeOf(() => gone.user(1, [{ op: "set", row: 1, column: "Name", value: "A" }]))).toBe("invalid_argument");
  });

  it("follow rows through a sheet written whole or sorted, when it still holds them", () => {
    const s = made(ABC);
    s.rewrite(sheet([["c", 3], ["new", 8], ["b", 2], ["a", 9]]));
    s.user(1, [set(2, "B"), set(3, "C")]);
    expect(s.names()).toEqual(["C", "new", "B", "a"]);
    // Its other cell was rewritten: nothing tells that it is the same row.
    expect(codeOf(() => s.user(1, [set(1, "A")]))).toBe("conflict");
  });

  it("are refused where the artifact was another kind in between, and when the revision is ahead", () => {
    const s = made(ABC);
    s.artifacts.update({ id: s.id, kind: "markdown", content: "# Prices" });
    expect(codeOf(() => s.user(1, [set(1, "A")]))).toBe("invalid_argument");
    expect(codeOf(() => s.artifacts.update({ id: s.id, ops: [set(1, "A")], madeTo: 1, expectedKind: "sheet" }))).toBe("conflict");
    s.artifacts.update({ id: s.id, kind: "sheet", content: ABC });
    expect(codeOf(() => s.user(1, [set(1, "A")]))).toBe("conflict");
    expect(codeOf(() => s.user(9, [set(1, "A")]))).toBe("conflict");
    s.artifacts.update({ id: s.id, title: "Renamed" });
    s.user(3, [set(1, "A")]);
    expect(s.names()).toEqual(["A", "b", "c"]);
  });

  it("without the revision go by number, as they always did; a stale expectedRevision still refuses", () => {
    const s = made(ABC);
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    s.agent(set(2, "A"));
    expect(s.names()).toEqual(["x", "A", "b", "c"]);
    expect(codeOf(() => s.artifacts.update({ id: s.id, ops: [set(1, "?")], expectedRevision: 1 }))).toBe("conflict");
  });

  it("are made once however often they are sent, and those made after them count rows with them in place", () => {
    const s = made(ABC);
    const add: SheetOp = { op: "insert", at: 2, rows: [["new"]] };
    const [ops, ids] = [[add, set(2, "NEW"), set(4, "C")], ["1", "2", "3"]];
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    s.user(1, [add], ["1"]);
    s.agent({ op: "insert", at: 1, rows: [["y"]] });
    // The first again with the next behind it; then all, as the page is left.
    s.user(1, ops.slice(0, 2), ids.slice(0, 2));
    s.user(1, ops, ids);
    const { revision } = s.artifacts.get(s.id);
    s.user(1, ops, ids);
    s.user(1, [add], ["1"]);
    expect(s.names()).toEqual(["y", "x", "a", "NEW", "b", "C"]);
    expect(s.artifacts.get(s.id).revision).toBe(revision);
    expect(codeOf(() => s.user(1, ops, ["1"]))).toBe("invalid_argument");
  });

  it("are followed past revisions the history leaves out", () => {
    const s = made(ABC);
    for (let i = 0; i < 80; i++) s.agent({ op: "insert", at: 1, rows: [[`x${i}`]] });
    s.user(2, [set(3, "B")]);
    expect(s.names().slice(-3)).toEqual(["a", "B", "c"]);
  });
});

describe("edits of a sheet others wrote in meanwhile", () => {
  it("do not follow rows told apart only by a column a whole write renamed or took out", () => {
    const todo = (names: string[], columns: string[]) => sheet(names.map((n) => [n, "todo"]), columns);
    const s = made(todo(["apple", "bean", "corn"], ["Name", "Status"]));
    s.rewrite(todo(["corn", "bean", "apple"], ["Task", "Status"]));
    expect(codeOf(() => s.user(1, [set(1, "done", 2)]))).toBe("conflict");
    s.rewrite(sheet([["Paris", "FR"], ["Lome", "TG"], ["Rome", "IT"]], ["City", "Country"]));
    expect(codeOf(() => s.user(1, [{ op: "remove_rows", rows: [2] }]))).toBe("conflict");
    // Rows with cells of their own in what is left are known.
    const own = made(sheet([["apple", 1], ["bean", 2]], ["Name", "Price"]));
    own.rewrite(sheet([["bean", 2], ["apple", 1]], ["Task", "Price"]));
    own.user(1, [set(1, 9, 2)]);
    expect(own.now().rows).toEqual([["bean", 2], ["apple", 9]]);
  });

  it("that changed nothing are not made again over what is written after them", () => {
    for (const ops of [[set(1, "A")], [set(1, "?"), set(1, "A")], [{ op: "insert", at: 1, rows: [["new"]] }, { op: "remove_rows", rows: [1] }]] as SheetOp[][]) {
      const s = made(sheet([["A", 1], ["b", 2]]));
      const ids = ops.map((_, i) => `e${i}`);
      s.user(1, ops, ids);
      const { revision } = s.artifacts.get(s.id);
      s.agent(set(1, "agent"));
      s.user(1, [...ops, set(2, "B")], [...ids, "next"]);
      expect(s.names()).toEqual(["agent", "B"]);
      expect(revision).toBe(1);
    }
  });

  it("that changed nothing are kept up to a number too, and an edit goes on after any number of them", () => {
    const s = made(ABC);
    for (let i = 0; i < 510; i++) s.user(1, [set(1, "a")], [`same-${i}`]);
    expect(s.kept()).toBe(500);
    s.user(1, [set(2, 7, 2)], ["other"]);
    expect(s.now().rows[1]).toEqual(["b", 7]);
    // Those after it dropped, an edit made before them is refused.
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    for (let i = 0; i < 500; i++) s.user(3, [set(1, "x")], [`again-${i}`]);
    expect(s.kept()).toBe(500);
    expect(codeOf(() => s.user(1, [set(1, 5)], ["late"]))).toBe("conflict");
  });

  it("are refused on a row taken out and put back alike, which is a revision", () => {
    const s = made(ABC);
    expect(s.agent({ op: "remove_rows", rows: [2] }, { op: "insert", at: 2, rows: [["b", 2]] }).revision).toBe(2);
    expect(codeOf(() => s.user(1, [set(2, "B")]))).toBe("conflict");
    s.user(2, [set(2, "B")]);
    expect(s.names()).toEqual(["a", "B", "c"]);
  });

  it("that take out what an op took out already count as made; after a whole write that is not certain", () => {
    const s = made(ABC);
    s.agent({ op: "remove_rows", rows: [2] }, { op: "remove_column", column: 2 });
    s.user(1, [{ op: "remove_rows", rows: [2] }, set(2, "C"), { op: "remove_rows", rows: [1] }, { op: "remove_column", column: 2 }], ["1", "2", "3", "4"]);
    expect(s.now().rows).toEqual([["C"]]);
    s.user(1, [{ op: "remove_rows", rows: [2] }], ["1"]);
    const only = made(ABC);
    only.agent({ op: "remove_rows", rows: [2] });
    only.user(1, [{ op: "remove_rows", rows: [2] }], ["1"]);
    only.user(1, [{ op: "remove_rows", rows: [2] }, set(1, "A")], ["1", "2"]);
    only.user(1, [{ op: "remove_rows", rows: [2] }, set(1, "A"), set(2, "C")], ["1", "2", "3"]);
    expect(only.names()).toEqual(["A", "C"]);
    const whole = made(ABC);
    whole.rewrite(sheet([["a", 1], ["b", 9], ["c", 3]]));
    expect(codeOf(() => whole.user(1, [{ op: "remove_rows", rows: [2] }]))).toBe("conflict");
  });

  it("do not take a row for removed that an agent took out and put back, or moved: it may be there still", () => {
    const remove: SheetOp = { op: "remove_rows", rows: [2] };
    const back: SheetOp = { op: "append", rows: [["b", 2]] };
    const moves: ((s: ReturnType<typeof made>) => void)[] = [
      (s) => s.agent(remove, back),
      (s) => (s.agent(remove), s.agent(back)),
      (s) => (s.agent(remove), s.rewrite(ABC)),
      (s) => (s.agent(remove), s.artifacts.restore({ id: s.id, revision: 1 })),
    ];
    for (const move of moves) {
      const s = made(ABC);
      move(s);
      expect(codeOf(() => s.user(1, [remove], ["1"]))).toBe("conflict");
      expect(s.names()).toContain("b");
    }
    // Rows added before it was taken out say nothing of it.
    const s = made(ABC);
    s.agent({ op: "append", rows: [["d"]] });
    s.agent(remove);
    s.user(1, [remove, set(1, "A")], ["1", "2"]);
    expect(s.names()).toEqual(["A", "c", "d"]);
  });

  it("go on from the last answered ones, with what its answer says of the sheet their author has", () => {
    const s = made(ABC);
    s.agent({ op: "insert", at: 1, rows: [["x"]] }, set(4, "agent"));
    const first = s.user(1, [{ op: "insert", at: 1, rows: [["mine"]] }, set(2, "A")], ["1", "2"]);
    // The author has mine, A, b, c.
    expect(s.names()).toEqual(["x", "mine", "A", "b", "agent"]);
    s.agent({ op: "remove_rows", rows: [4] });
    const next = (ops: SheetOp[], from: { revision: number; view?: SheetView | null }, ids: string[]) =>
      s.artifacts.update({ id: s.id, ops, madeTo: from.revision, opIds: ids, view: from.view ?? undefined, author: "user" });
    const second = next([set(4, "C")], first, ["3"]);
    expect(s.names()).toEqual(["x", "mine", "A", "C"]);
    expect(second.over).toEqual([{ opId: "3", row: 4, column: "Name", author: "agent", value: "agent" }]);
    // Sent again, its answer lost, it is not made twice; b is gone, which its author does not see yet.
    expect(next([set(4, "C")], first, ["3"]).revision).toBe(second.revision);
    expect(codeOf(() => next([set(3, "B")], second, ["4"]))).toBe("conflict");
    const third = next([{ op: "remove_rows", rows: [3] }, set(3, "C2")], second, ["4", "5"]);
    expect(s.names()).toEqual(["x", "mine", "A", "C2"]);
    expect(third.over).toBeUndefined();
    // Nobody else wrote: the two are the same.
    expect(s.user(third.revision, [set(1, "M")], ["6"])).not.toHaveProperty("view");
  });

  it("that were all made already leave the rest of the request to be done, and that is a revision of its own", () => {
    const s = made(ABC);
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    const write = (more: { title?: string; itemId?: string | null }) => s.artifacts.update({ id: s.id, ops: [set(1, "A"), { op: "append", rows: [["d"]] }], opIds: ["1", "2"], madeTo: 1, author: "user", ...more });
    const first = write({});
    expect(write({})).toEqual(first);
    s.agent(set(1, "y"));
    const renamed = write({ title: "Renamed" });
    expect(renamed).toMatchObject({ title: "Renamed", revision: first.revision + 2 });
    expect(s.names()).toEqual(["y", "A", "b", "c", "d"]);
    // What comes next is numbered through that revision too.
    s.artifacts.update({ id: s.id, ops: [set(4, "D")], opIds: ["3"], madeTo: renamed.revision, view: renamed.view ?? undefined, author: "user" });
    expect(s.names()).toEqual(["y", "A", "b", "c", "D"]);
    const item = s.item();
    expect(write({ itemId: item }).item?.id).toBe(item);
    expect(s.names()).toEqual(["y", "A", "b", "c", "D"]);
  });

  it("refuse a view that is not of the revision they are made to", () => {
    const s = made(ABC);
    const views: SheetView[] = [
      { rows: { of: 3, to: 9, runs: [] } },
      { rows: { of: 3, to: 3, runs: [[2, 0, 2]] } },
      { rows: { of: 3, to: 3, runs: [[0, 0, 2], [1, 2, 1]] } },
      { rows: { of: 3, to: 3, runs: [[0, 0, 2]] }, gone: { rows: [1], columns: [] } },
      { columns: { of: 2, to: 3, runs: [] } },
      { cells: [[5, 0, 1, "agent"]] },
    ];
    // More than a sheet can hold: refused before anything is made of it.
    for (const of of [MAX_SHEET_ROWS + 1, 5e9]) views.push({ rows: { of, to: 3, runs: [] } }, { columns: { of, to: 2, runs: [] } });
    for (const view of views) expect([view, codeOf(() => s.artifacts.update({ id: s.id, ops: [set(1, "A")], madeTo: 1, view }))]).toEqual([view, "invalid_argument"]);
  });

  it("go over a cell someone else wrote, which stays in the history, and tell of it, also when sent again", () => {
    const s = made(ABC);
    s.agent({ op: "insert", at: 1, rows: [["x"]] });
    s.agent(set(2, "agent"), set(3, "b too"), set(4, "C"));
    const ops = [set(1, "mine"), set(1, "mine again"), set(3, "C"), set(3, 30, 2)];
    const ids = ["1", "2", "3", "4"];
    const told = [{ opId: "1", row: 2, column: "Name", author: "agent", value: "agent" }];
    expect(s.user(1, ops, ids).over).toEqual(told);
    expect(s.names()).toEqual(["x", "mine again", "b too", "C"]);
    expect(parseSheet(s.artifacts.get(s.id, 3).content).rows[1]![0]).toBe("agent");
    s.agent({ op: "insert", at: 1, rows: [["y"]] });
    expect(s.user(1, ops, ids).over).toEqual([{ ...told[0], row: 3 }]);
    // Once more on top of its own: nothing new to tell of.
    expect(s.user(1, [...ops, set(1, "third")], [...ids, "5"]).over).toEqual([{ ...told[0], row: 3 }]);
    // The same user's other tab, moments before: kept as well.
    const { revision } = s.artifacts.get(s.id);
    s.artifacts.update({ id: s.id, ops: [set(1, "tab")], author: "user" });
    expect(s.user(revision, [set(1, "here")]).over).toEqual([{ row: 1, column: "Name", author: "user", value: "tab" }]);
    expect(parseSheet(s.artifacts.get(s.id, revision + 1).content).rows[0]![0]).toBe("tab");
  });

  it("say so without the value once the history has dropped it", () => {
    const s = made(ABC);
    s.agent(set(1, "agent"));
    s.user(1, [set(1, "mine")], ["1"]);
    for (let i = 0; i < 60; i++) s.artifacts.update({ id: s.id, ops: [set(3, i, 2)], author: i % 2 ? "user" : "agent" });
    expect(s.user(1, [set(1, "mine")], ["1"]).over).toEqual([{ opId: "1", row: 1, column: "Name", author: "agent" }]);
  });

  it("name columns by number, and rows there were, whether or not others wrote since", () => {
    const s = made(ABC);
    const wrong: SheetOp[] = [{ op: "set", row: 1, column: "Name", value: "A" }, set(9, "A"), set(1, "A", 9), { op: "remove_rows", rows: [4] }, { op: "insert", at: 5, rows: [["d"]] }];
    for (const op of wrong) expect([op, codeOf(() => s.user(1, [op]))]).toEqual([op, "invalid_argument"]);
    s.agent({ op: "append", rows: Array.from({ length: 9 }, () => ["x"]) }, { op: "add_column", name: "Key" });
    for (const op of wrong) expect([op, codeOf(() => s.user(1, [op]))]).toEqual([op, "invalid_argument"]);
  });

  it("are refused after a write that scattered more rows than are kept", () => {
    const rows = Array.from({ length: MAX_SHEET_RUNS + 5 }, (_, i): SheetCell[] => [`r${i}`, i]);
    const s = made(sheet(rows));
    s.rewrite(sheet([...rows].reverse()));
    expect(codeOf(() => s.user(1, [set(1, "A")]))).toBe("conflict");
    s.user(2, [set(1, "A")]);
    // Moved as a block, it is followed.
    s.rewrite(sheet([...s.now().rows.slice(500), ...s.now().rows.slice(0, 500)]));
    s.user(3, [set(1, "B")]);
    expect(s.names().indexOf("B")).toBe(rows.length - 500);
  });
});

describe("where a sheet written whole took its rows", () => {
  const read = (rows: SheetCell[][], columns?: string[]) => parseSheet(sheet(rows, columns ?? ["Name"]));
  const to = (before: Sheet, after: Sheet) => {
    const { rows } = movesBetween(before, after);
    const out = before.rows.map((_, i) => (rows ? null : i) as number | null);
    for (const [a, b, n] of rows?.runs ?? []) for (let i = 0; i < n; i++) out[a + i] = b + i;
    return out;
  };
  const names = (text: string) => read([...text].map((c) => [c === "-" ? null : c]));

  it("knows a row by its cells, and one of several alike only by the rows on both sides", () => {
    const cases: [string, string, (number | null)[]][] = [
      ["abc", "cab", [1, 2, 0]],
      ["a--b", "xa--b", [1, 2, 3, 4]],
      ["a--b", "a---b", [0, null, null, 4]],
      ["a--b", "a-b", [0, null, null, 2]],
      ["--", "---", [null, null]],
      ["ssa", "sas", [null, null, 1]],
      ["a-b", "c-d", [null, null, null]],
      ["a-b-c", "a-c", [0, null, null, null, 2]],
      ["ab", "ab", [0, 1]],
    ];
    for (const [before, after, expected] of cases) expect([before, after, to(names(before), names(after))]).toEqual([before, after, expected]);
  });

  it("compares rows in the columns both have", () => {
    const before = read([["a", 1], ["b", 2]], ["Name", "Price"]);
    expect(to(before, read([[2, null, "B"], [1, "a", "?"], [2, "b", "!"]], ["Price", "Name", "Note"]))).toEqual([1, 2]);
    expect(movesBetween(before, read([["a", 1]], ["Who", "What"]))).toEqual({ rows: { of: 2, to: 1, runs: [] }, columns: { of: 2, to: 2, runs: [] }, whole: true });
  });
});

it("random edits by two sides at once land on the row they were made to, or are refused", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  let landed = 0;
  for (let round = 0; round < 400; round++) {
    // Each row's second cell says which row it is, and is never edited; many first cells are alike.
    let id = 0;
    const row = (): SheetCell[] => [["x", null, "y"][random(3)]!, ++id];
    const base: Sheet = { columns: [{ name: "Name", type: "text" }, { name: "Id", type: "number" }], rows: Array.from({ length: 1 + random(5) }, row) };
    const structural = (length: number): SheetOp => (length === 0 || random(2) ? { op: "insert", at: 1 + random(length + 1), rows: [row()] } : { op: "remove_rows", rows: [1 + random(length)] });
    let now = base;
    const steps = Array.from({ length: random(4) }, () => {
      const { sheet, moves } = applyWithMoves(now, [structural(now.rows.length)]);
      now = sheet;
      return { moves, ids: [], revision: 0, made: true, author: "agent" as const };
    });
    let seen = base;
    const ops: SheetOp[] = [];
    for (let i = random(3); i > 0; i--) {
      ops.push(structural(seen.rows.length));
      seen = applyWithMoves(seen, ops.slice(-1)).sheet;
    }
    if (seen.rows.length === 0) continue;
    const target = random(seen.rows.length);
    ops.push(set(target + 1, "edited"));
    const out = renumber({ ops, ids: [] }, steps, now, 0);
    if (!out) continue;
    landed++;
    const after = applyWithMoves(now, out.ops).sheet;
    expect(after.rows.filter((r) => r[0] === "edited")).toEqual([["edited", seen.rows[target]![1]]]);
  }
  expect(landed).toBeGreaterThan(150);
});

it("random edits sent on from each answer land as those sent all together from the start", () => {
  let seed = 11;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  let followed = 0;
  for (let round = 0; round < 600; round++) {
    const start: Sheet = { columns: ["A", "B"].map((name) => ({ name, type: "text" as const })), rows: Array.from({ length: 1 + random(5) }, (_, i) => [`r${i}`, null]) };
    const op = (sheet: Sheet): SheetOp => {
      const [rows, columns, kind] = [sheet.rows.length, sheet.columns.length, random(10)];
      if (kind < 4 && rows > 0) return set(1 + random(rows), `v${random(999)}`, 1 + random(columns));
      if (kind < 6 && rows > 0) return { op: "remove_rows", rows: [1 + random(rows)] };
      if (kind === 6 && columns > 1) return { op: "remove_column", column: 1 + random(columns) };
      if (kind === 7) return { op: "add_column", name: `C${random(1e6)}`, at: 1 + random(columns + 1) };
      return { op: "insert", at: 1 + random(rows + 1), rows: [[`n${random(999)}`]] };
    };
    let [now, seen, revision] = [start, start, 1];
    const steps: Parameters<typeof renumber>[1] = [];
    const write = (ops: SheetOp[], ids: string[]) => {
      const { sheet, moves } = applyWithMoves(now, ops);
      now = sheet;
      steps.push({ moves, ids, revision: ++revision, made: true, author: ids.length > 0 ? "user" : "agent" });
    };
    const all = { ops: [] as SheetOp[], ids: [] as string[] };
    let from = { steps: 0, view: undefined as SheetView | undefined };
    for (let turn = 0; turn < 4; turn++) {
      for (let i = random(3); i > 0; i--) write([op(now)], []);
      const ops: SheetOp[] = [];
      for (let i = 1 + random(2); i > 0; i--) {
        ops.push(op(seen));
        seen = applyWithMoves(seen, ops.slice(-1)).sheet;
      }
      const ids = ops.map((_, i) => `${turn}-${i}`);
      all.ops.push(...ops);
      all.ids.push(...ids);
      const together = renumber(all, steps, now, revision);
      const onward = renumber({ ops, ids, view: from.view }, steps.slice(from.steps), now, revision);
      expect(onward?.ops).toEqual(together?.ops);
      expect(onward?.view).toEqual(together?.view);
      expect(onward?.over).toEqual(together?.over.filter((o) => o.edit >= all.ops.length - ops.length).map((o) => ({ ...o, edit: o.edit - (all.ops.length - ops.length) })));
      if (!onward) break;
      followed++;
      write(onward.ops, ids);
      from = { steps: steps.length, view: onward.view ?? undefined };
    }
  }
  expect(followed).toBeGreaterThan(600);
});
