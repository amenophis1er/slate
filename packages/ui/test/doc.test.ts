import { describe, expect, it } from "vitest";
import { firstLine, looksLikeMermaid, outlineOf, remarkCallouts, slug, toggleTask } from "../src/doc";

describe("a document's headings", () => {
  it("get the ids a hand-written link expects, and repeats are told apart", () => {
    const taken = new Set<string>();
    expect(slug("Open questions", taken)).toBe("open-questions");
    expect(slug("What's next? (v2)", taken)).toBe("whats-next-v2");
    expect(slug("Open questions", taken)).toBe("open-questions-1");
    expect(slug("Étapes clés", taken)).toBe("étapes-clés");
    expect(slug("!!!", taken)).toBe("section");
  });

  it("make an outline whose levels start at the document's shallowest heading", () => {
    expect(
      outlineOf([
        { id: "a", depth: 2, text: "Checklist" },
        { id: "b", depth: 3, text: " Carriers " },
        { id: "c", depth: 5, text: "Too deep" },
        { id: "d", depth: 2, text: "" },
      ]),
    ).toEqual([
      { id: "a", level: 1, text: "Checklist" },
      { id: "b", level: 2, text: "Carriers" },
    ]);
    expect(outlineOf([])).toEqual([]);
  });
});

describe("a task in a document", () => {
  const doc = "# Plan\n\n- [ ] Rates\n- [x] Provider\n  1. [ ] Nested\n> - [X] Quoted\nnot a task [ ]\n";
  it("is ticked and unticked on its own line, and nothing else moves", () => {
    expect(toggleTask(doc, 3)).toBe(doc.replace("- [ ] Rates", "- [x] Rates"));
    expect(toggleTask(doc, 4)).toBe(doc.replace("- [x] Provider", "- [ ] Provider"));
    expect(toggleTask(doc, 5)).toBe(doc.replace("1. [ ] Nested", "1. [x] Nested"));
    expect(toggleTask(doc, 6)).toBe(doc.replace("- [X] Quoted", "- [ ] Quoted"));
    expect(toggleTask(doc, 7)).toBeNull();
    expect(toggleTask(doc, 1)).toBeNull();
    expect(toggleTask(doc, 99)).toBeNull();
  });
  it("starts a document at its first line of text", () => {
    expect(firstLine("\n\n# Plan\n")).toBe(3);
    expect(firstLine("")).toBe(1);
  });
});

describe("callouts", () => {
  const quote = (text: string) => ({ type: "root", children: [{ type: "blockquote", children: [{ type: "paragraph", children: [{ type: "text", value: text }] }] }] });
  it("tag a quote that opens with a marker and take the marker out", () => {
    const tree = quote("[!WARNING]\nMind the gap.");
    remarkCallouts()(tree);
    const node = tree.children[0] as { data?: { hProperties?: Record<string, unknown> }; children: { children: { value: string }[] }[] };
    expect(node.data?.hProperties).toEqual({ dataCallout: "warning" });
    expect(node.children[0]!.children[0]!.value).toBe("Mind the gap.");
  });
  it("leave an ordinary quote, and a marker that is not on its own line, alone", () => {
    for (const text of ["Just a quote.", "[!NOTE] inline", "[!SHOUT]\nno such kind"]) {
      const tree = quote(text);
      remarkCallouts()(tree);
      expect((tree.children[0] as { data?: unknown }).data).toBeUndefined();
    }
  });
});

describe("a code block without a language", () => {
  it("is taken for a Mermaid diagram when its first line opens one", () => {
    for (const code of ["flowchart TD\n  A --> B", "  graph LR\nA-->B", "sequenceDiagram\n  A->>B: hi", "%% a note\nstateDiagram-v2\n  [*] --> On", "erDiagram\n", "pie title Pets"]) {
      expect(looksLikeMermaid(code), code).toBe(true);
    }
    for (const code of ["This is a snippet", "graph the results by week", "flowchart of the process", "const pie = 3.14;", "piece of cake", ""]) {
      expect(looksLikeMermaid(code), code).toBe(false);
    }
  });
});
