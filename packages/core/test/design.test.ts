import { describe, expect, it } from "vitest";
import { applyDesignOps, describeDesignOps, familyOf, parseDesign, sectionsOf, serializeDesign } from "../src/index.js";
import { codeOf, setup } from "./helpers.js";

const NOW = "2026-12-01T10:00:00.000Z";
const svg = (fill: string, size = 512) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="50%" cy="50%" r="40%" fill="${fill}"/></svg>`;
const messageOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return null;
};

describe("a design's text", () => {
  it("is read leniently and written a frame per line, with ids from names and sizes from the SVG", () => {
    const design = parseDesign(
      JSON.stringify({
        frames: [
          { name: "Roaster's seal", content: svg("#e8572a", 256) },
          { name: "Hero", content: "<h1>Ember</h1>", width: 1440, height: 900 },
          { name: "Seal, bean", content: `<svg viewBox="0 0 300 200"></svg>`, parent: "Roaster's seal" },
        ],
      }),
    );
    expect(design.frames.map((f) => [f.id, f.kind, f.width, f.height, f.parent])).toEqual([
      ["roaster-s-seal", "svg", 256, 256, null],
      ["hero", "html", 1440, 900, null],
      ["seal-bean", "svg", 300, 200, "roaster-s-seal"],
    ]);
    const text = serializeDesign(design);
    expect(text.split("\n")).toHaveLength(8);
    expect(design.note).toBeNull();
    expect(parseDesign(text)).toEqual(design);
    expect(serializeDesign(parseDesign('{"frames":[]}'))).toBe('{\n  "frames": []\n}\n');
    // Entities an agent escaped in a name or note are the characters it meant.
    expect(parseDesign('{"frames":[{"name":"Pulse &amp; iron","note":"heart &lt;3","content":"<svg/>"}]}').frames[0]).toMatchObject({ name: "Pulse & iron", note: "heart <3" });
    expect(messageOf(() => parseDesign("<svg/>"))).toContain("a design's content is JSON");
    expect(messageOf(() => parseDesign('{"frames":[{"content":"x"}]}'))).toContain("design: frames.0.name");
  });
});

describe("design ops", () => {
  const board = () => parseDesign(JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }, { name: "Mark", content: svg("blue") }] }));

  it("change one frame, keeping its earlier contents as iterations to restore or branch from", () => {
    let d = applyDesignOps(board(), [{ op: "update_frame", frame: "seal", content: svg("green"), change: "Greener" }], NOW);
    d = applyDesignOps(d, [{ op: "update_frame", frame: "Seal", content: svg("teal") }], NOW);
    const seal = d.frames[0]!;
    expect(seal.content).toContain("teal");
    // Each iteration says what made it: the first nothing, the green one "Greener".
    expect(seal.iterations.map((i) => i.note)).toEqual([null, "Greener"]);
    expect(seal.change).toBeNull();
    expect(describeDesignOps([{ op: "update_frame", frame: "seal", change: "Greener" }])).toBe("Updated frame seal: Greener");
    expect(seal.iterations.map((i) => i.content.match(/fill="(\w+)"/)![1])).toEqual(["red", "green"]);
    expect(d.frames[1]!.iterations).toEqual([]);

    // Back to the first: the current one is kept as the newest iteration.
    d = applyDesignOps(d, [{ op: "restore_iteration", frame: "seal", iteration: 1 }], NOW);
    expect(d.frames[0]!.content).toContain("red");
    expect(d.frames[0]!.iterations.map((i) => i.content.match(/fill="(\w+)"/)![1])).toEqual(["green", "teal"]);

    // A variant from an iteration sits after its family, sized like its parent.
    d = applyDesignOps(d, [{ op: "duplicate_frame", frame: "seal", iteration: 1, name: "Seal, green" }], NOW);
    expect(d.frames.map((f) => `${f.id}<${f.parent ?? ""}`)).toEqual(["seal<", "seal-green<seal", "mark<"]);
    expect(d.frames[1]!.content).toContain("green");
    d = applyDesignOps(d, [{ op: "add_frame", name: "Seal, bean", content: svg("brown"), parent: "seal-green" }], NOW);
    expect(d.frames.map((f) => f.id)).toEqual(["seal", "seal-green", "seal-bean", "mark"]);
    expect(familyOf(d, d.frames[2]!).map((f) => f.id)).toEqual(["seal", "seal-green", "seal-bean"]);

    // Choosing one unchooses the rest of its family only.
    d = applyDesignOps(d, [{ op: "choose_frame", frame: "mark" }, { op: "choose_frame", frame: "seal-green" }, { op: "choose_frame", frame: "seal-bean" }], NOW);
    expect(d.frames.filter((f) => f.chosen).map((f) => f.id)).toEqual(["seal-bean", "mark"]);

    // Removing a frame keeps its variants, under its parent.
    d = applyDesignOps(d, [{ op: "remove_frame", frame: "seal-green" }], NOW);
    expect(d.frames.find((f) => f.id === "seal-bean")!.parent).toBe("seal");
  });

  it("fail naming the op, and say what the frames are", () => {
    expect(messageOf(() => applyDesignOps(board(), [{ op: "update_frame", frame: "seal", content: "x" }, { op: "update_frame", frame: "logo", content: "y" }], NOW))).toBe(
      "op 2 (update_frame): the board has no frame 'logo'; its frames are 'seal', 'mark'",
    );
    expect(messageOf(() => applyDesignOps(board(), [{ op: "restore_iteration", frame: "seal", iteration: 1 }], NOW))).toContain("has 0 earlier iterations");
    expect(describeDesignOps([{ op: "update_frame", frame: "seal" }])).toBe("Updated frame seal");
  });
});

describe("design artifacts", () => {
  it("are changed frame by frame, each change a revision that names its frame", () => {
    const { services, project } = setup();
    const made = services.artifacts.create({ projectId: project.id, kind: "design", title: "Ember", content: JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }, { name: "Mark", content: svg("blue") }] }) });
    const after = services.artifacts.update({ id: made.id, ops: [{ op: "update_frame", frame: "seal", content: svg("green") }] });
    expect(after.revision).toBe(2);
    expect(services.artifacts.revisions(made.id)[0]).toMatchObject({ revision: 2, note: "Updated frame seal" });
    // Only that frame's line changed.
    const lines = (t: string) => t.split("\n");
    const changed = lines(after.content).filter((l, i) => l !== lines(made.content)[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toContain('"id":"seal"');
    // Sheet ops do not apply to a design, nor frame ops to a sheet.
    expect(codeOf(() => services.artifacts.update({ id: made.id, ops: [{ op: "append", rows: [["x"]] }] }))).toBe("invalid_argument");
    const sheet = services.artifacts.create({ projectId: project.id, kind: "sheet", title: "S", content: '{"columns":["a"]}' });
    expect(codeOf(() => services.artifacts.update({ id: sheet.id, ops: [{ op: "remove_frame", frame: "x" }] }))).toBe("invalid_argument");
  });

  it("hide and show quietly: no iteration, and a run of them is one revision", () => {
    const { services, project } = setup();
    const made = services.artifacts.create({ projectId: project.id, kind: "design", title: "E", content: JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }] }) });
    services.artifacts.update({ id: made.id, ops: [{ op: "update_frame", frame: "seal", content: svg("green"), change: "Greener" }], author: "user" });
    for (const c of ["a", "b", "c", "d"]) services.artifacts.update({ id: made.id, ops: [{ op: "update_frame", frame: "seal", content: svg(c), quiet: true }], author: "user" });
    const now = services.artifacts.get(made.id);
    expect(now.revision).toBe(6);
    const frame = JSON.parse(now.content).frames[0];
    expect(frame.iterations).toHaveLength(1);
    expect(frame.change).toBe("Greener");
    expect(services.artifacts.revisions(made.id).map((r) => [r.revision, r.note])).toEqual([
      [6, "Changed what shows in frame seal"],
      [2, "Updated frame seal: Greener"],
      [1, null],
    ]);
  });

  it("keep the last selected shape of the open frame once it is let go", () => {
    const { services, project } = setup();
    const made = services.artifacts.create({ projectId: project.id, kind: "design", title: "E", content: JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }, { name: "Mark", content: svg("blue") }] }) });
    const crust = { path: "/1", name: "Crust", kind: "path", markup: "<path/>" };
    services.artifacts.setFocus(made.key!, "seal", crust);
    expect(services.artifacts.focused()).toMatchObject({ selection: { name: "Crust" }, last_selection: null });
    services.artifacts.setFocus(made.key!, "seal", null);
    expect(services.artifacts.focused()).toMatchObject({ selection: null, last_selection: { name: "Crust", at: expect.any(String) } });
    // Another frame has its own.
    services.artifacts.setFocus(made.key!, "mark", null);
    expect(services.artifacts.focused()).toMatchObject({ selection: null, last_selection: null });
  });
});

describe("a design's sections", () => {
  it("group frames under titled rounds with notes, in order, the untitled one first", () => {
    let d = parseDesign(JSON.stringify({ note: "Coffee brand", sections: [{ name: "Round 1", note: "Six directions" }], frames: [{ name: "A", content: "<svg/>", section: "Round 1" }, { name: "Loose", content: "<svg/>" }] }));
    expect(sectionsOf(d).map((s) => [s.name, s.note, s.frames.map((f) => f.id)])).toEqual([
      [null, null, ["loose"]],
      ["Round 1", "Six directions", ["a"]],
    ]);
    // A new round, a variant that follows its parent's section, a frame moved, a section renamed and put first.
    d = applyDesignOps(d, [
      { op: "add_frame", name: "B", content: "<svg/>", section: "Round 2" },
      { op: "add_frame", name: "A2", content: "<svg/>", parent: "a" },
      { op: "set_section", name: "Round 2", note: "B, refined" },
      { op: "update_frame", frame: "loose", section: "Round 2" },
      { op: "set_section", name: "Round 1", rename: "First round", at: 2 },
      { op: "describe_board", note: "Ember, logo proposals" },
    ], "2026-12-01T00:00:00.000Z");
    expect(d.note).toBe("Ember, logo proposals");
    expect(sectionsOf(d).map((s) => [s.name, s.note, s.frames.map((f) => f.id)])).toEqual([
      ["Round 2", "B, refined", ["loose", "b"]],
      ["First round", "Six directions", ["a", "a2"]],
    ]);
    const text = serializeDesign(d);
    expect(parseDesign(text)).toEqual(d);
    expect(text).toContain('"note": "Ember, logo proposals"');
    expect(describeDesignOps([{ op: "set_section", name: "Round 2" }, { op: "describe_board", note: "x" }])).toBe("Set section Round 2, Described the board");
  });
});

