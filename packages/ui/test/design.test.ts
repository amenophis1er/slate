import { describe, expect, it } from "vitest";
import { compareDesigns, readDesign } from "../src/design";

const frame = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id.toUpperCase(), kind: "svg", width: 100, height: 100, content: `<svg id="${id}"/>`, parent: null, chosen: false, iterations: [], note: null, change: null, section: null, ...extra });
const board = (b: Record<string, unknown>) => readDesign(JSON.stringify(b));

describe("compareDesigns", () => {
  it("names what changed on the board and in each frame, in board order", () => {
    const before = board({ sections: [{ name: "Round 1", note: null }], frames: [frame("a", { section: "Round 1" }), frame("b"), frame("c")] });
    const after = board({
      note: "Levain",
      sections: [{ name: "Round 1", note: "Six" }, { name: "Round 2", note: null }],
      frames: [frame("a", { section: "Round 1", content: "<svg id='a2'/>" }), frame("b", { chosen: true, name: "Bee", section: "Round 2" }), frame("d")],
    });
    const { board: lines, frames } = compareDesigns(before, after);
    expect(lines).toEqual(["Board note added", "Section “Round 1”: note added", "Section “Round 2” added"]);
    expect(frames.map((f) => [f.id, f.what, f.details])).toEqual([
      ["a", "redrawn", []],
      ["b", "edited", ["Renamed from “B”", "Moved to “Round 2”", "Chosen"]],
      ["d", "added", []],
      ["c", "removed", []],
    ]);
    expect(compareDesigns(after, after)).toEqual({ board: [], frames: [] });
  });
});
