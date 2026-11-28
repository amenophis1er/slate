import { describe, expect, it } from "vitest";
import { fileTarget, inRange, rangeLabel } from "../src/refs";

describe("file ref targets", () => {
  it("splits the path from a line range", () => {
    expect(fileTarget("src/a.ts")).toEqual({ path: "src/a.ts", lines: null });
    expect(fileTarget("src/a.ts#L40")).toEqual({ path: "src/a.ts", lines: { start: 40, end: 40 } });
    expect(fileTarget("src/a.ts#L40-80")).toEqual({ path: "src/a.ts", lines: { start: 40, end: 80 } });
    expect(fileTarget("notes#todo.md")).toEqual({ path: "notes#todo.md", lines: null });
  });

  it("labels the range and tests membership", () => {
    expect(rangeLabel({ start: 7, end: 7 })).toBe("L7");
    expect(rangeLabel({ start: 40, end: 80 })).toBe("L40–80");
    expect(inRange({ start: 40, end: 80 }, 40)).toBe(true);
    expect(inRange({ start: 40, end: 80 }, 80)).toBe(true);
    expect(inRange({ start: 40, end: 80 }, 81)).toBe(false);
    expect(inRange(null, 1)).toBe(false);
  });
});
