import { describe, expect, it } from "vitest";
import { parseCanvas, serializeCanvas } from "../../core/src/canvas";
import { parseDesign, serializeDesign } from "../../core/src/design";
import { parseSheet, serializeSheet } from "../../core/src/sheet";
import { sameText } from "../src/stored";

describe("sameText", () => {
  it("knows a sheet written by hand in what the server keeps of it", () => {
    const written = JSON.stringify({ columns: ["Name", { name: "Price" }, { name: "Done", type: "checkbox" }], rows: [["Tea", 4.5], [], ["Milk", 1, true]] });
    const stored = serializeSheet(parseSheet(written));
    expect(sameText("sheet", stored, written)).toBe(true);
    for (const other of [written.replace("Tea", "Tee"), written.replace("Price", "Cost"), written.replace("checkbox", "text"), written.replace(",[]", "")]) expect(sameText("sheet", stored, other)).toBe(false);
  });

  it("knows a board written by hand in what the server keeps of it", () => {
    const frames = [{ name: "Logo &amp; mark", content: "<svg></svg>", note: "a &lt; b" }, { name: "Two", content: "<p>2</p>", parent: "logo &amp; mark", width: 400 }, { name: "Three", content: "<p>3</p>", parent: "two", section: "More" }];
    for (const written of [JSON.stringify({ note: "Board", sections: ["More"], frames: frames.map(({ parent, ...f }, i) => (i === 1 ? f : { ...f, ...(parent ? { parent } : {}) })) }), JSON.stringify(frames.slice(0, 1))]) {
      const stored = serializeDesign(parseDesign(written));
      expect(sameText("design", stored, written)).toBe(true);
      expect(sameText("design", stored, stored)).toBe(true);
      expect(sameText("design", stored, written.replace("<svg></svg>", "<svg><g/></svg>"))).toBe(false);
      // Taken out, a note is a change.
      expect(sameText("design", stored, written.replace(',"note":"a &lt; b"', ""))).toBe(false);
    }
    expect(sameText("design", "{", "[")).toBe(false);
  });

  it("tells a board's text apart by all the server keeps of it", () => {
    const frame = { name: "Logo", kind: "html", width: 400, height: 300, content: "<p>1</p>", parent: null, chosen: false, note: "n", change: "c", section: "More", iterations: [{ content: "<p>0</p>", note: "first", at: "2026-01-01" }] };
    const board = { note: "Board", sections: [{ name: "More", note: "s" }], frames: [frame, { name: "Two", content: "" }] };
    const written = JSON.stringify(board);
    const stored = serializeDesign(parseDesign(written));
    expect(sameText("design", stored, written)).toBe(true);
    const others: object[] = [
      ...Object.entries({ name: "Mark", kind: "svg", width: 401, height: 301, content: "<p>2</p>", parent: "two", chosen: true, note: null, change: "d", section: null }).map(([key, value]) => ({ ...board, frames: [{ ...frame, [key]: value }, board.frames[1]] })),
      ...Object.entries({ content: "<p>9</p>", note: "second", at: "2026-01-02" }).map(([key, value]) => ({ ...board, frames: [{ ...frame, iterations: [{ ...frame.iterations[0], [key]: value }] }, board.frames[1]] })),
      { ...board, note: null },
      { ...board, sections: [{ name: "More", note: "t" }] },
      { ...board, frames: [...board.frames].reverse() },
    ];
    for (const other of others) expect([other, sameText("design", stored, JSON.stringify(other))]).toEqual([other, false]);
  });

  it("tells a sheet's columns apart by the type the server gives them, and does not take an unreadable text for an empty one", () => {
    const stored = JSON.stringify({ columns: [{ name: "Price", type: "text" }], rows: [[1]] });
    expect(sameText("sheet", stored, JSON.stringify({ columns: ["Price"], rows: [[1]] }))).toBe(false);
    expect(sameText("sheet", '{"columns":[],"rows":[]}', '{"columns":["A"]}')).toBe(false);
    const drawing = (...elements: object[]) => serializeCanvas(parseCanvas(JSON.stringify({ elements })));
    const box = { type: "rectangle", x: 0, y: 0 };
    expect(sameText("canvas", drawing(box), JSON.stringify([box]))).toBe(true);
    for (const other of [JSON.stringify([box]), "{", '{"elements":[1]}']) expect(sameText("canvas", drawing(), other)).toBe(false);
    expect(sameText("canvas", drawing(box), JSON.stringify({ elements: [box], appState: { viewBackgroundColor: "#fff" } }))).toBe(false);
  });
});
