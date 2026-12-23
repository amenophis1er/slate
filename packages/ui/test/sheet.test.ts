import { describe, expect, it } from "vitest";
import type { Sheet } from "../src/api";
import { cellFrom, follow, nextColumnName, pasteOps, readSheet, toTsv, withOps } from "../src/sheet";

const sheet: Sheet = {
  columns: [
    { name: "Task", type: "text" },
    { name: "Hours", type: "number" },
    { name: "Done", type: "checkbox" },
  ],
  rows: [
    ["Write", 2, true],
    ["Test", null, false],
  ],
};

describe("a sheet in the page", () => {
  it("is read from an artifact's content, and an unreadable one is empty", () => {
    expect(readSheet(JSON.stringify(sheet))).toEqual(sheet);
    expect(readSheet("nope")).toEqual({ columns: [], rows: [] });
    expect(readSheet("{}")).toEqual({ columns: [], rows: [] });
  });

  it("shows an edit at once, as the server will apply it", () => {
    const next = withOps(sheet, [
      { op: "set", row: 2, column: 2, value: 1.5 },
      { op: "append", rows: [["Ship"]] },
      { op: "add_column", name: "Owner", type: "text", at: 2 },
      { op: "rename_column", column: "Done", name: "Finished" },
      { op: "remove_rows", rows: [1] },
    ]);
    expect(next.columns.map((c) => c.name)).toEqual(["Task", "Owner", "Hours", "Finished"]);
    expect(next.rows).toEqual([
      ["Test", null, 1.5, false],
      ["Ship", null, null, null],
    ]);
    expect(withOps(next, [{ op: "remove_column", column: "owner" }, { op: "insert", at: 1, rows: [["Plan", 1, true]] }]).rows[0]).toEqual(["Plan", 1, true]);
    expect(sheet.rows).toHaveLength(2);
  });

  it("reads what is typed by the column's type", () => {
    expect(cellFrom("", "number")).toBeNull();
    expect(cellFrom(" 6,90 ", "number")).toBe(6.9);
    expect(cellFrom("about 7", "number")).toBe("about 7");
    expect(cellFrom("12", "text")).toBe("12");
    expect([cellFrom("yes", "checkbox"), cellFrom("0", "checkbox"), cellFrom("later", "checkbox")]).toEqual([true, false, "later"]);
    expect(nextColumnName(sheet)).toBe("Column 4");
    expect(nextColumnName({ columns: [{ name: "column 2", type: "text" }], rows: [] })).toBe("Column 3");
  });

  it("copies as tab-separated text and pastes it back over cells, adding rows past the end", () => {
    expect(toTsv(sheet)).toBe("Task\tHours\tDone\nWrite\t2\ttrue\nTest\t\tfalse");
    expect(pasteOps(sheet, "3\tno\textra\n4,5\tyes\nShip\n", 1, 1)).toEqual([
      { op: "set", row: 2, column: 2, value: 3 },
      { op: "set", row: 2, column: 3, value: false },
      { op: "append", rows: [[null, 4.5, true], [null, "Ship"]] },
    ]);
  });
});

describe("follow", () => {
  const sheet = (names: string, columns = ["Name"]) => ({ columns: columns.map((name) => ({ name, type: "text" as const })), rows: [...names].map((c) => columns.map((_, i) => (c === "-" || i > 0 ? null : c))) });
  const row = (before: string, after: string, at: number) => follow(sheet(before), sheet(after), { row: at, column: 0 })?.row ?? null;
  it("keeps a cell on its row, told from others like it by those around it, and on its column", () => {
    expect(row("abc", "xabc", 1)).toBe(2);
    expect(row("abc", "ac", 1)).toBe(null);
    expect(row("abc", "axc", 1)).toBe(1);
    expect(row("a-b-", "xa-b-", 1)).toBe(2);
    expect(row("a--", "a--", 2)).toBe(2);
    expect(follow(sheet("ab", ["Name", "Note"]), { columns: sheet("", ["Note", "Name"]).columns, rows: [[null, "a"], [null, "b"]] }, { row: 0, column: 1 })).toEqual({ row: 0, column: 0 });
    expect(follow(sheet("ab", ["Name", "Note"]), sheet("ab"), { row: 0, column: 1 })).toBe(null);
  });

  const table = (columns: string[], ...rows: (string | number | null)[][]): Sheet => ({ columns: columns.map((name) => ({ name, type: "text" })), rows });
  const before = table(["Name", "Price", "Status"], ["Assam", 4, "todo"], ["Sencha", 6, "todo"], ["Rooibos", 3, "todo"]);
  const at = { row: 1, column: 1 };
  it("finds the row when its columns are in another order too, were added to, or one was taken out or renamed", () => {
    expect(follow(before, table(["Status", "Price", "Name"], ["todo", 3, "Rooibos"], ["todo", 4, "Assam"], ["todo", 6, "Sencha"]), at)).toEqual({ row: 2, column: 1 });
    expect(follow(before, table(["Key", "Name", "Price"], ["k", "Sencha", 6], ["k", "Assam", 4], ["k", "Rooibos", 3]), at)).toEqual({ row: 0, column: 2 });
    expect(follow(before, table(["Name", "Cost", "Status"], ["Sencha", 6, "todo"], ["Assam", 4, "todo"], ["Rooibos", 3, "todo"]), at)).toEqual({ row: 0, column: 1 });
  });

  it("finds a row that was changed by what is still its own, and leaves no cell active when it is not certain", () => {
    // Every row changed, and moved.
    expect(follow(before, table(["Name", "Price", "Status"], ["Rooibos", 3, "done"], ["Sencha", 6, "done"], ["Assam", 4, "done"]), { row: 0, column: 0 })).toEqual({ row: 2, column: 0 });
    // Its name is on one row and its price on another.
    expect(follow(before, table(["Name", "Price", "Status"], ["Sencha", 4, "done"], ["Assam", 6, "done"], ["Rooibos", 3, "todo"]), at)).toBe(null);
    // Another table with as many rows.
    expect(follow(before, table(["Name", "Price", "Status"], ["Lome", 1, "x"], ["Paris", 2, "x"], ["Rome", 5, "x"]), at)).toBe(null);
    // One of two alike was taken out.
    expect(row("a-b-", "a-b", 3)).toBe(null);
  });

  it("keeps a row like others while all above it or all below it is as it was", () => {
    expect(row("ab--", "ab--x", 3)).toBe(3);
    expect(row("a-----", "a-----x", 3)).toBe(3);
    expect(row("a-----", "xa-----", 3)).toBe(4);
    expect(row("abcb", "abcbx", 3)).toBe(3);
    expect(row("a---", "x---", 1)).toBe(1);
    expect(row("a-a-a", "a-a", 3)).toBe(1);
    // Changed both above and below it.
    expect(row("a-----b", "x-----y-", 3)).toBe(null);
  });
});
