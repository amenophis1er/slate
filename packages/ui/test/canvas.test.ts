import { describe, expect, it } from "vitest";
import { connectArrows, isSkeleton, readScene, writeScene } from "../src/canvas";

describe("a canvas in the page", () => {
  it("is read from an artifact's content, and an unreadable one is empty", () => {
    expect(readScene('{"type":"excalidraw","elements":[{"type":"text"},7],"appState":{"viewBackgroundColor":"#fff"},"files":{}}')).toEqual({
      elements: [{ type: "text" }],
      appState: { viewBackgroundColor: "#fff" },
      files: {},
    });
    expect(readScene("nope")).toEqual({ elements: [], appState: {}, files: {} });
    expect(readScene("[]")).toEqual({ elements: [], appState: {}, files: {} });
  });

  it("tells an agent's short elements from drawn ones", () => {
    expect(isSkeleton([{ type: "rectangle", x: 0, y: 0 }])).toBe(true);
    expect(isSkeleton([{ type: "rectangle", version: 3, seed: 11 }])).toBe(false);
    expect(isSkeleton([{ type: "rectangle", version: 3, seed: 11 }, { type: "arrow", start: { id: "a" } }])).toBe(true);
    expect(isSkeleton([])).toBe(false);
  });

  it("is saved without deleted elements or images no longer on it", () => {
    const text = writeScene(
      [
        { id: "a", type: "image", fileId: "f1" },
        { id: "b", type: "image", fileId: "f2", isDeleted: true },
        { id: "c", type: "text" },
      ],
      "#fafafa",
      { f1: { dataURL: "data:1" }, f2: { dataURL: "data:2" } },
    );
    expect(JSON.parse(text)).toEqual({ elements: [{ id: "a", type: "image", fileId: "f1" }, { id: "c", type: "text" }], appState: { viewBackgroundColor: "#fafafa" }, files: { f1: { dataURL: "data:1" } } });
  });

  it("draws an agent's arrow between the two shapes it names, edge to edge", () => {
    const shop = { id: "shop", type: "rectangle", x: 0, y: 0, width: 180, height: 70 };
    const pay = { id: "pay", type: "rectangle", x: 320, y: 0, width: 180, height: 70 };
    const ship = { id: "ship", type: "diamond", x: 320, y: 180, width: 180, height: 110 };
    const [, , , across, down, placed, loose] = connectArrows([
      shop,
      pay,
      ship,
      { type: "arrow", x: 0, y: 0, start: { id: "shop" }, end: { id: "pay" } },
      { type: "arrow", x: 0, y: 0, start: { id: "pay" }, end: { id: "ship" } },
      { type: "arrow", x: 5, y: 5, points: [[0, 0], [9, 9]], start: { id: "shop" }, end: { id: "pay" } },
      { type: "arrow", x: 5, y: 5, start: { id: "shop" }, end: { id: "nowhere" } },
    ]);
    // From the shop's right edge to the provider's left one, on the line of their centres, with a gap at each end.
    expect(across).toMatchObject({ x: 186, y: 35, points: [[0, 0], [128, 0]] });
    // Straight down, from under the provider to the diamond's top point.
    expect(down).toMatchObject({ x: 410, y: 76, points: [[0, 0], [0, 98]] });
    expect(placed).toMatchObject({ x: 5, y: 5, points: [[0, 0], [9, 9]] });
    expect(loose).toEqual({ type: "arrow", x: 5, y: 5, start: { id: "shop" }, end: { id: "nowhere" } });
  });
});
