import { describe, expect, it } from "vitest";
import { diffCounts, diffLines, foldDiff } from "../src/diff";

const show = (before: string, after: string) => diffLines(before, after).map((l) => `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`);
/** Applying a comparison to its old text gives the new one, and the other way round. */
function roundTrips(before: string, after: string) {
  const lines = diffLines(before, after);
  expect(lines.filter((l) => l.kind !== "add").map((l) => l.text)).toEqual(before === "" ? [] : before.replace(/\n$/, "").split("\n"));
  expect(lines.filter((l) => l.kind !== "del").map((l) => l.text)).toEqual(after === "" ? [] : after.replace(/\n$/, "").split("\n"));
  return lines;
}

describe("diffLines", () => {
  it("names the lines added and removed, keeping the rest in order", () => {
    expect(show("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual([" a", "-b", "+B", " c", "+d"]);
    expect(show("", "a\nb")).toEqual(["+a", "+b"]);
    expect(show("a\nb", "")).toEqual(["-a", "-b"]);
    expect(show("same\n", "same")).toEqual([" same"]);
    expect(show("a\r\nb\r\n", "a\nb\n")).toEqual([" a", " b"]);
  });

  it("finds the shortest script through moved and repeated lines", () => {
    const lines = roundTrips("a\nb\nc\na\nb\nb\na", "c\nb\na\nb\na\nc");
    expect(diffCounts(lines)).toEqual({ added: 2, removed: 3 });
    roundTrips("x\n\n\ny\n\nz", "\nx\n\ny\nz\n\n");
    roundTrips("one\ntwo\nthree", "three\ntwo\none");
  });

  it("still gives a true comparison of two texts with nothing in common, however long", () => {
    const before = Array.from({ length: 4000 }, (_, i) => `old ${i}`).join("\n");
    const after = Array.from({ length: 4000 }, (_, i) => `new ${i}`).join("\n");
    expect(diffCounts(roundTrips(`head\n${before}\ntail`, `head\n${after}\ntail`))).toEqual({ added: 4000, removed: 4000 });
  });
});

describe("foldDiff", () => {
  it("keeps the lines around each change and folds the long unchanged stretches", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const after = [...before];
    after[9] = "line ten";
    const parts = foldDiff(diffLines(before.join("\n"), after.join("\n")), 2);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ skipped: 7 });
    expect("lines" in parts[1]! && parts[1].lines.map((l) => `${l.kind}:${l.text}`)).toEqual(["same:line 8", "same:line 9", "del:line 10", "add:line ten", "same:line 11", "same:line 12"]);
    expect(parts[2]).toEqual({ skipped: 8 });
    // No change at all: one fold. A single unchanged line between changes is shown, not folded.
    expect(foldDiff(diffLines("a\nb\nc", "a\nb\nc"))).toEqual([{ skipped: 3 }]);
    expect(foldDiff(diffLines("a\nb\nc", "A\nb\nC"), 0)).toHaveLength(1);
  });
});
