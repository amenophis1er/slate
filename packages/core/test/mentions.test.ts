import { describe, expect, it } from "vitest";
import { keyTokens, mentionsIn, saysNoItem } from "../src/index.js";

const wanted = new Set(["SLT-42", "SLT-7", "aB3xY9_-qZ"]);
const found = (message: string) => Object.fromEntries([...mentionsIn(message, wanted)].map(([id, m]) => [id, m.partial]));

describe("mentionsIn", () => {
  it("finds ids and keys as whole tokens, keys in any case", () => {
    expect(found("fix: slt-42 and aB3xY9_-qZ\n\nslate: SLT-7")).toEqual({ "SLT-42": false, "aB3xY9_-qZ": false, "SLT-7": false });
    expect(found("chore: SLT-420, XSLT-42 and ab3xy9_-qz are other things")).toEqual({});
    expect(mentionsIn("slate: SLT-42", new Set()).size).toBe(0);
  });

  it("marks a mention (part) only from a slate: line", () => {
    expect(found("wip\n\nslate: SLT-42 (part)")).toEqual({ "SLT-42": true });
    expect(found("wip\n\nSlate : slt-42 ( PART ), SLT-7")).toEqual({ "SLT-42": true, "SLT-7": false });
    expect(found("SLT-42 (part) of the story, said in the text")).toEqual({ "SLT-42": false });
    expect(found("wip\n\nslate: SLT-420 (part)\nslate: SLT-42")).toEqual({ "SLT-42": false });
    // Another slate: line naming it plainly lifts the marker; the key in the subject does not.
    expect(found("wip\n\nslate: SLT-42 (part)\nslate: SLT-42")).toEqual({ "SLT-42": false });
    expect(found("SLT-42: first step\n\nslate: SLT-42 (part)")).toEqual({ "SLT-42": true });
    expect(found("wip\n\nslate: SLT-42 (partial), SLT-7 (part 2/3)")).toEqual({ "SLT-42": true, "SLT-7": true });
  });

  it("says which mentions stand on a slate: line, and which only in the text", () => {
    const how = (message: string) => Object.fromEntries(mentionsIn(message, wanted));
    expect(how("fix: a regression from SLT-7\n\nslate: slt-42")).toEqual({
      "SLT-7": { partial: false, trailer: false },
      "SLT-42": { partial: false, trailer: true },
    });
    expect(how("SLT-42: a step\n\nslate: SLT-42 (part)")).toEqual({ "SLT-42": { partial: true, trailer: true } });
    expect(how("see aB3xY9_-qZ\n\nslate: aB3xY9_-qZ")).toEqual({ "aB3xY9_-qZ": { partial: false, trailer: true } });
    // Only a line that starts with "slate:" is one.
    expect(how("SLT-42 in the text, not slate: SLT-42")).toEqual({ "SLT-42": { partial: false, trailer: false } });
  });
});

describe("saysNoItem and keyTokens", () => {
  it("reads a slate: none line and lists key-shaped tokens once, upper case", () => {
    expect(saysNoItem("release: 1.2.0\n\nslate: none")).toBe(true);
    expect(saysNoItem("  Slate:  NONE  ")).toBe(true);
    expect(saysNoItem("slate: none of these")).toBe(false);
    expect(saysNoItem("no slate: none here")).toBe(false);
    expect(keyTokens("fix slt-42, SLT-42 and UTF-8; not SLT-42x, toolong-1 or a-1")).toEqual(["SLT-42", "UTF-8"]);
  });
});
