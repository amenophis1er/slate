import { describe, expect, it } from "vitest";
import { footer } from "../src/print/data";
import { landscape, paperFor, planTable } from "../src/print/paper";

describe("paper", () => {
  it("is Letter where printers hold it, else A4", () => {
    expect(["en-US", "fr-CA", "en-GB", "fr", "ja-JP", "not a tag!"].map((l) => paperFor(l).name)).toEqual(["Letter", "Letter", "A4", "A4", "A4", "A4"]);
    const a4 = paperFor("fr-FR");
    expect(a4.width).toBeLessThan((174 / 25.4) * 96);
    expect(landscape(a4).width).toBeLessThan((261 / 25.4) * 96);
    expect(landscape(a4).height).toBeLessThan((172 / 25.4) * 96);
  });

  it("says key, revision and date at a page's foot", () => {
    expect(footer({ key: "SLT-A3", revision: 4, updatedAt: "2026-12-22T12:00:00.000Z" })).toBe("SLT-A3  ·  revision 4  ·  22 Dec 2026");
    expect(footer({ key: null, revision: 1, updatedAt: "2026-12-22T12:00:00.000Z" })).toBe("revision 1  ·  22 Dec 2026");
  });
});

describe("a table on paper", () => {
  const paper = paperFor("fr-FR");
  const columns = (n: number, width: number) => Array.from({ length: n }, () => width);

  it("stays upright while it fits, then is turned, then set smaller", () => {
    expect(planTable(columns(4, 150), paper)).toEqual({ landscape: false, zoom: 1, parts: [[0, 1, 2, 3]] });
    expect(planTable(columns(6, 150), paper)).toMatchObject({ landscape: true, zoom: 1 });
    const smaller = planTable(columns(8, 150), paper);
    expect(smaller.parts).toHaveLength(1);
    expect(smaller.zoom).toBeCloseTo(landscape(paper).width / 1200);
  });

  it("goes in parts of about the same width when it is wider still, each with the first column", () => {
    const plan = planTable(columns(25, 100), paper);
    expect(plan.parts.map((p) => p[0])).toEqual([0, 0]);
    expect(plan.parts.flat().filter((c) => c !== 0)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(Math.abs(plan.parts[0]!.length - plan.parts[1]!.length)).toBeLessThanOrEqual(1);
    for (const part of plan.parts) expect(part.length * 100 * plan.zoom).toBeLessThanOrEqual(landscape(paper).width);
  });

  it("does not repeat a first column that would take the page, and gives a column wider than a page its own part", () => {
    const plan = planTable([900, 900, 5000, 300], paper);
    expect(plan.parts.flat()).toEqual([0, 1, 2, 3]);
    expect(plan.parts).toContainEqual([2]);
  });
});
