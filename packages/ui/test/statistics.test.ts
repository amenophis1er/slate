import { describe, expect, it } from "vitest";
import type { ItemMove } from "../src/api";
import { axis, columnTimes } from "../src/statistics";

const HOUR = 3_600_000;
const column = (key: string, kind: "backlog" | "active" | "review" | "done", label = key) => ({ key, label, kind });
const move = (from: ReturnType<typeof column> | null, to: ReturnType<typeof column>, hour: number): ItemMove => ({ itemId: "i", projectId: "p", from, to, by: null, client: null, at: new Date(hour * HOUR).toISOString() });

describe("a chart's axis", () => {
  it("is even, whole, and reaches the highest value", () => {
    expect([0, 1, 3, 4, 5, 9, 23, 100, 240].map(axis)).toEqual([[0, 1], [0, 1], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 2, 4, 6], [0, 5, 10], [0, 10, 20, 30], [0, 50, 100], [0, 100, 200, 300]]);
  });
});

describe("time in each column", () => {
  const [todo, doing, check, done] = [column("todo", "backlog"), column("doing", "active"), column("check", "review"), column("done", "done")];
  it("adds up an item's stays, counts on where it is, and stops at done", () => {
    const back = [move(null, todo, 0), move(todo, doing, 2), move(doing, check, 5), move(check, { ...doing, label: "In progress" }, 6)];
    expect(columnTimes(back, [], 10 * HOUR)).toEqual({
      whole: true,
      times: [
        { key: "todo", label: "todo", ms: 2 * HOUR, now: false },
        { key: "doing", label: "In progress", ms: 7 * HOUR, now: true },
        { key: "check", label: "check", ms: HOUR, now: false },
      ],
    });
    expect(columnTimes([...back, move(doing, done, 8)], [], 99 * HOUR).times.map((t) => [t.key, t.ms / HOUR, t.now])).toEqual([["todo", 2, false], ["doing", 5, false], ["check", 1, false]]);
  });
  it("names a column and takes its kind as the board has it now", () => {
    const moves = [move(null, todo, 0), move(todo, check, 2)];
    expect(columnTimes(moves, [{ ...todo, label: "Ideas" }, { ...check, kind: "done" }], 9 * HOUR).times).toEqual([{ key: "todo", label: "Ideas", ms: 2 * HOUR, now: false }]);
  });
  it("says nothing of an item without moves, and that an older one's beginning is not known", () => {
    expect(columnTimes([])).toEqual({ times: [], whole: false });
    expect(columnTimes([move(todo, doing, 1)], [], 3 * HOUR)).toEqual({ whole: false, times: [{ key: "doing", label: "doing", ms: 2 * HOUR, now: true }] });
  });
});
