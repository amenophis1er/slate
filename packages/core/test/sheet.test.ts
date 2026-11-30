import { describe, expect, it } from "vitest";
import { applySheetOps, parseSheet, serializeSheet, sheetToTsv } from "../src/index.js";
import { codeOf, setup } from "./helpers.js";

const messageOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return null;
};

describe("a sheet's text", () => {
  it("is read leniently and written one row per line, with a type for each column", () => {
    const sheet = parseSheet('{"columns":["Carrier",{"name":"Price"},"Tracked",{"name":"Note","type":"text"}],"rows":[["DHL",9.4,true],["Colis Privé",6.9,false,"cheapest"]]}');
    expect(sheet.columns).toEqual([
      { name: "Carrier", type: "text" },
      { name: "Price", type: "number" },
      { name: "Tracked", type: "checkbox" },
      { name: "Note", type: "text" },
    ]);
    expect(sheet.rows[0]).toEqual(["DHL", 9.4, true, null]);
    const text = serializeSheet(sheet);
    expect(text.split("\n")).toEqual([
      "{",
      '  "columns": [',
      '    {"name":"Carrier","type":"text"},',
      '    {"name":"Price","type":"number"},',
      '    {"name":"Tracked","type":"checkbox"},',
      '    {"name":"Note","type":"text"}',
      "  ],",
      '  "rows": [',
      '    ["DHL",9.4,true,null],',
      '    ["Colis Privé",6.9,false,"cheapest"]',
      "  ]",
      "}",
      "",
    ]);
    expect(parseSheet(text)).toEqual(sheet);
    expect(serializeSheet(parseSheet('{"columns":[]}'))).toBe('{\n  "columns": [],\n  "rows": []\n}\n');
    expect(sheetToTsv(sheet)).toBe("Carrier\tPrice\tTracked\tNote\nDHL\t9.4\ttrue\t\nColis Privé\t6.9\tfalse\tcheapest");
  });

  it("is refused with what is wrong", () => {
    expect(messageOf(() => parseSheet("| a | b |"))).toContain("a sheet's content is JSON");
    expect(messageOf(() => parseSheet('{"rows":[]}'))).toContain("sheet: columns");
    expect(messageOf(() => parseSheet('{"columns":["a"],"rows":[["x","y"]]}'))).toBe("row 1 has 2 cells; the sheet has 1 columns");
    expect(messageOf(() => parseSheet('{"columns":["a","A"]}'))).toContain("'A' is there twice");
    expect(messageOf(() => parseSheet('{"columns":["a"],"rows":[[{"x":1}]]}'))).toContain("sheet: rows.0.0");
  });
});

describe("sheet ops", () => {
  const start = () => parseSheet('{"columns":["Task","Done"],"rows":[["Write",true],["Test",false],["Ship",false]]}');

  it("change cells, rows and columns in order, numbered from 1", () => {
    const out = applySheetOps(start(), [
      { op: "set", row: 2, column: "done", value: true },
      { op: "set", row: 3, column: 1, value: "Release" },
      { op: "append", rows: [["Announce"]] },
      { op: "insert", at: 1, rows: [["Plan", true]] },
      { op: "add_column", name: "Owner", at: 2 },
      { op: "set", row: 1, column: "Owner", value: "Ada" },
      { op: "rename_column", column: "Done", name: "Finished" },
      { op: "remove_rows", rows: [2, 5] },
    ]);
    expect(out.columns.map((c) => `${c.name}:${c.type}`)).toEqual(["Task:text", "Owner:text", "Finished:checkbox"]);
    expect(out.rows).toEqual([
      ["Plan", "Ada", true],
      ["Test", null, true],
      ["Release", null, false],
    ]);
    expect(applySheetOps(out, [{ op: "remove_column", column: "owner" }]).rows[0]).toEqual(["Plan", true]);
    // The sheet given is left as it was.
    expect(start().rows).toHaveLength(3);
  });

  it("fail naming the op, and keep nothing of a list that fails", () => {
    expect(messageOf(() => applySheetOps(start(), [{ op: "set", row: 1, column: "Done", value: false }, { op: "set", row: 9, column: "Task", value: "x" }]))).toBe(
      "op 2 (set): the sheet has 3 rows; there is no row 9",
    );
    expect(messageOf(() => applySheetOps(start(), [{ op: "set", row: 1, column: "Owner", value: "x" }]))).toBe("op 1 (set): the sheet has no column 'Owner'; its columns are 'Task', 'Done'");
    expect(messageOf(() => applySheetOps(start(), [{ op: "append", rows: [["a", true, "extra"]] }]))).toBe("op 1 (append): row 1 of the new rows has 3 cells; the sheet has 2 columns");
    expect(messageOf(() => applySheetOps(start(), [{ op: "add_column", name: "task" }]))).toContain("'task' is there twice");
    expect(messageOf(() => applySheetOps(start(), [{ op: "insert", at: 9, rows: [["x"]] }]))).toContain("rows can be inserted at 1 to 4");
  });
});

describe("sheet artifacts", () => {
  it("are stored in canonical form and changed by ops, each a revision", () => {
    const { services, project } = setup();
    const made = services.artifacts.create({ projectId: project.id, kind: "sheet", title: "Carriers", content: '{"columns":["Carrier","Price"],"rows":[["DHL",9.4]]}' });
    expect(made.kind).toBe("sheet");
    expect(made.content).toBe('{\n  "columns": [\n    {"name":"Carrier","type":"text"},\n    {"name":"Price","type":"number"}\n  ],\n  "rows": [\n    ["DHL",9.4]\n  ]\n}\n');

    const user = services.artifacts.update({ id: made.id, ops: [{ op: "set", row: 1, column: "Price", value: 9.9 }], author: "user" });
    // An agent that read revision 1 appends without an expected revision: both changes stand.
    const agent = services.artifacts.update({ id: made.id, ops: [{ op: "append", rows: [["Colis Privé", 6.9]] }] });
    expect([user.revision, agent.revision]).toEqual([2, 3]);
    expect(parseSheet(agent.content).rows).toEqual([["DHL", 9.9], ["Colis Privé", 6.9]]);

    expect(codeOf(() => services.artifacts.update({ id: made.id, ops: [{ op: "set", row: 5, column: "Price", value: 1 }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: made.id, content: "not json" }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.update({ id: made.id, content: "{}", ops: [{ op: "append", rows: [[1]] }] }))).toBe("invalid_argument");
    expect(codeOf(() => services.artifacts.create({ projectId: project.id, kind: "sheet", title: "Bad", content: "# not a sheet" }))).toBe("invalid_argument");
    expect(services.artifacts.get(made.id).revision).toBe(3);
    // An edit of the text must leave a sheet.
    expect(services.artifacts.update({ id: made.id, edits: [{ old: '"DHL"', new: '"DHL Express"' }] }).revision).toBe(4);
    expect(codeOf(() => services.artifacts.update({ id: made.id, edits: [{ old: '"rows"', new: "rows" }] }))).toBe("invalid_argument");

    // The user's edit (2) and the agent's append (3) stand apart; the agent's text edit (4) is not by ops.
    expect(services.artifacts.revisions(made.id).map((r) => `${r.revision}:${r.author}`)).toEqual(["4:agent", "3:agent", "2:user", "1:agent"]);

    const doc = services.artifacts.create({ projectId: project.id, title: "Doc", content: "text" });
    expect(codeOf(() => services.artifacts.update({ id: doc.id, ops: [{ op: "append", rows: [["x"]] }] }))).toBe("invalid_argument");
  });

  it("keep one author's cell edits made close together as one revision", () => {
    let clock = Date.parse("2026-03-01T10:00:00Z");
    const { services, project } = setup({ now: () => new Date(clock).toISOString() });
    const made = services.artifacts.create({ projectId: project.id, kind: "sheet", title: "Tasks", content: '{"columns":["Task"],"rows":[["a"],["b"],["c"]]}' });
    const set = (row: number, value: string, extra: Record<string, unknown> = {}) => {
      clock += 10_000;
      return services.artifacts.update({ id: made.id, ops: [{ op: "set", row, column: 1, value }], author: "user", ...extra });
    };
    set(1, "A");
    set(2, "B");
    expect(set(3, "C").revision).toBe(4);
    // Revision 1 stays; 2 and 3 were steps of the same burst as 4.
    expect(services.artifacts.revisions(made.id).map((r) => r.revision)).toEqual([4, 1]);
    // A note marks a revision worth keeping, another author starts a new one, and so does a pause.
    set(1, "A!", { note: "Checked with Ada" });
    set(2, "B!");
    set(3, "C!", { author: "agent" });
    clock += 5 * 60_000;
    set(1, "A?", { author: "agent" });
    set(2, "B?", { author: "agent" });
    expect(services.artifacts.revisions(made.id).map((r) => `${r.revision}:${r.author}${r.note ? "*" : ""}`)).toEqual(["9:agent", "7:agent", "6:user", "5:user*", "4:user", "1:agent"]);
    expect(services.artifacts.get(made.id, 6).content).toContain('["B!"]');
  });
});
