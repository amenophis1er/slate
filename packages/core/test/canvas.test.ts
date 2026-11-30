import { describe, expect, it } from "vitest";
import { parseCanvas, serializeCanvas } from "../src/index.js";
import { codeOf, setup } from "./helpers.js";

const messageOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return null;
};

describe("a canvas's text", () => {
  it("is an Excalidraw scene, written with an element per line", () => {
    const scene = parseCanvas('{"elements":[{"id":"api","type":"rectangle","x":0,"y":0,"label":{"text":"API"}},{"type":"arrow","x":10,"y":10}],"appState":{"viewBackgroundColor":"#fff"}}');
    expect(scene.elements).toHaveLength(2);
    expect(serializeCanvas(scene).split("\n")).toEqual([
      "{",
      '  "type": "excalidraw",',
      '  "version": 2,',
      '  "elements": [',
      '    {"id":"api","type":"rectangle","x":0,"y":0,"label":{"text":"API"}},',
      '    {"type":"arrow","x":10,"y":10}',
      "  ],",
      '  "appState": {"viewBackgroundColor":"#fff"},',
      '  "files": {}',
      "}",
      "",
    ]);
    expect(parseCanvas(serializeCanvas(scene))).toEqual(scene);
    // A bare list of elements is a scene, and an empty one is fine.
    expect(parseCanvas('[{"type":"text","x":0,"y":0,"text":"hi"}]').elements).toHaveLength(1);
    expect(serializeCanvas(parseCanvas('{"elements":[]}'))).toContain('"elements": [],');
  });

  it("is refused with what is wrong", () => {
    expect(messageOf(() => parseCanvas("graph TD; A-->B"))).toContain("a canvas's content is JSON");
    expect(messageOf(() => parseCanvas('{"shapes":[]}'))).toContain("elements is required");
    expect(messageOf(() => parseCanvas('{"elements":[{"x":1}]}'))).toContain("element 1 needs a type");
    expect(messageOf(() => parseCanvas('{"elements":[{"id":"a","type":"text"},{"id":"a","type":"text"}]}'))).toBe("canvas: two elements have the id 'a'");
    expect(messageOf(() => parseCanvas('{"elements":[],"files":[]}'))).toBe("canvas: files is an object");
  });
});

describe("canvas artifacts", () => {
  it("are stored in canonical form; a run of saves by one author is kept as one revision", () => {
    let clock = Date.parse("2026-03-01T10:00:00Z");
    const { services, project } = setup({ now: () => new Date(clock).toISOString() });
    const made = services.artifacts.create({ projectId: project.id, kind: "canvas", title: "Flow", content: '[{"id":"a","type":"rectangle","x":0,"y":0}]' });
    expect(made.content.split("\n")[3]).toBe('  "elements": [');
    expect(codeOf(() => services.artifacts.create({ projectId: project.id, kind: "canvas", title: "Bad", content: "{}" }))).toBe("invalid_argument");

    const draw = (x: number) => {
      clock += 1000;
      return services.artifacts.update({ id: made.id, content: `[{"id":"a","type":"rectangle","x":${x},"y":0}]`, author: "user", burst: true });
    };
    draw(10);
    draw(20);
    expect(draw(30).revision).toBe(4);
    expect(services.artifacts.revisions(made.id).map((r) => r.revision)).toEqual([4, 1]);
    // An agent's edit of one element, by exact text, is a revision of its own.
    clock += 1000;
    const edited = services.artifacts.update({ id: made.id, edits: [{ old: '"x":30', new: '"x":300' }] });
    expect(parseCanvas(edited.content).elements[0]).toMatchObject({ id: "a", x: 300 });
    expect(codeOf(() => services.artifacts.update({ id: made.id, edits: [{ old: '"type":"rectangle"', new: '"kind":"rectangle"' }] }))).toBe("invalid_argument");
    expect(services.artifacts.revisions(made.id).map((r) => `${r.revision}:${r.author}`)).toEqual(["5:agent", "4:user", "1:agent"]);
  });
});
