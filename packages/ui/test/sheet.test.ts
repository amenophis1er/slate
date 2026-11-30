import { describe, expect, it } from "vitest";
import type { Sheet } from "../src/api";
import { cellFrom, nextColumnName, pasteOps, readSheet, toTsv, withOps } from "../src/sheet";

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
