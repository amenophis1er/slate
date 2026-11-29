import { describe, expect, it } from "vitest";
import { commitStamp, heatStep, itemStamp, scopeFrom, scopeParam, touchKey } from "../src/touch";

describe("touch map helpers", () => {
  it("steps a value by thirds of the column's maximum", () => {
    expect([0, 1, 2, 3].map((v) => heatStep(v, 3))).toEqual([0, 1, 2, 3]);
    expect([1, 2].map((v) => heatStep(v, 2))).toEqual([2, 3]);
    expect(heatStep(5, 0)).toBe(0);
    expect(heatStep(34, 100)).toBe(2);
    expect(heatStep(67, 100)).toBe(3);
  });

  it("round-trips the milestone scope through the URL, a missing one falling back", () => {
    for (const scope of ["Alpha", null, undefined]) expect(scopeFrom(scopeParam(scope), "Other")).toBe(scope);
    expect(scopeFrom(null, "Alpha")).toBe("Alpha");
    expect(scopeFrom(null, undefined)).toBeUndefined();
  });

  it("keys components apart from packages and Other", () => {
    expect(touchKey({ kind: "component", id: "views" })).toBe("component:views");
    expect(touchKey({ kind: "package", id: "package:@app/core" })).toBe("package:@app/core");
    expect(touchKey({ kind: "other", id: "other" })).toBe("other");
  });

  it("fingerprints the commit index so a new related commit changes it", () => {
    const one = { a: { count: 1, last: { sha: "a1", shortSha: "a1", date: "2026-01-01T00:00:00.000Z" } } };
    const two = { ...one, b: { count: 1, last: { sha: "b1", shortSha: "b1", date: "2026-01-02T00:00:00.000Z" } } };
    expect(commitStamp(undefined)).toBe("");
    expect(commitStamp(one)).not.toBe(commitStamp(two));
    expect(commitStamp(two)).toBe(commitStamp({ b: two.b, a: one.a }));
    expect(itemStamp(undefined)).toBe("0");
    expect(itemStamp(one.a)).toBe("1:a1");
  });
});
