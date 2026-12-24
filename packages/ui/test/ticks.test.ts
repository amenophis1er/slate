import { type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, describe, it } from "vitest";
import { toggleTask } from "../src/doc";
import { DOC_PLUGINS } from "../src/docrender";
import { pointsOf, setPoint, tasksOf, tickIn, withTicksOf } from "@slate/core/ticks";

describe("tickIn", () => {
  const text = (...lines: string[]) => lines.join("\n");
  it("ticks the task where it is by then, once", () => {
    expect(tickIn("- [ ] zero\n- [ ] one", "- [ ] one", 1)).toEqual({ content: "- [ ] zero\n- [x] one" });
    expect(tickIn("- [x] one", "- [ ] one\n- [ ] two", 1)).toEqual({ content: "- [x] one" });
    expect(tickIn("- [ ] one\n\nmore", "- [x] one", 1)).toEqual({ content: "- [ ] one\n\nmore" });
    expect(tickIn("- [ ] two", "- [ ] one", 1)).toEqual({ missing: "“one” is not in it as it was" });
  });

  it("tells one of several alike by its headings and list items, or by its place when only ticks changed, and else does not guess", () => {
    const seen = text("## Api", "- [ ] Tests", "- [ ] Docs", "## Ui", "- [ ] Tests");
    // The agent ticked the same one: it is done, and the other is not touched.
    const agent = text("## Api", "- [x] Tests", "- [ ] Docs", "## Ui", "- [ ] Tests");
    expect(tickIn(agent, seen, 2)).toEqual({ content: agent });
    expect(tickIn(`${agent}\n\nDone by the agent.`, seen, 2)).toEqual({ content: `${agent}\n\nDone by the agent.` });
    expect(tickIn(text("## Ui", "- [ ] Tests", "## Api", "- [ ] Tests"), seen, 2)).toEqual({ content: text("## Ui", "- [ ] Tests", "## Api", "- [x] Tests") });
    expect(tickIn(text("## Ui", "- [ ] Tests"), seen, 2)).toEqual({ missing: "it is not certain which task “Tests” is now" });
    const nested = text("- Api", "  - [ ] Tests", "- Ui", "  - [ ] Tests");
    expect(tickIn(`Intro\n${nested}`, nested, 4)).toEqual({ content: text("Intro", "- Api", "  - [ ] Tests", "- Ui", "  - [x] Tests") });
    const twice = text("- [ ] a", "- [ ] a");
    expect(tickIn(text("- [x] a", "- [ ] a"), twice, 2)).toEqual({ content: text("- [x] a", "- [x] a") });
    for (const now of ["- [ ] a", text("- [ ] a", "- [ ] a", "- [ ] a"), text("", "- [ ] a", "- [ ] a")]) expect(tickIn(now, twice, 1)).toHaveProperty("missing");
    expect(tickIn(twice, "- [ ] a", 1)).toHaveProperty("missing");
  });

  it("knows a task by its words, whatever the number or bullet of it and of the items it is in", () => {
    expect(tickIn("1. [ ] Order\n2. [ ] Ship", "1. [ ] Ship", 1)).toEqual({ content: "1. [ ] Order\n2. [x] Ship" });
    expect(tickIn("Now\n\n* [ ] Ship", "1) [ ] Ship", 1)).toEqual({ content: "Now\n\n* [x] Ship" });
    const seen = text("1. Api", "   - [ ] Tests", "2. Ui", "   - [ ] Tests");
    expect(tickIn(text("1. First", "2. Api", "   * [ ] Tests", "3. Ui", "   * [ ] Tests"), seen, 4)).toEqual({ content: text("1. First", "2. Api", "   * [ ] Tests", "3. Ui", "   * [x] Tests") });
    // Alike but for their numbers, they are told apart by their place only.
    const twice = text("1. [ ] a", "2. [ ] a");
    expect(tickIn(text("1. [ ] a", "2. [x] a"), twice, 1)).toEqual({ content: text("1. [x] a", "2. [x] a") });
    expect(tickIn(text("1. [ ] new", "2. [ ] a", "3. [ ] a"), twice, 2)).toHaveProperty("missing");
    // One in a quote is another.
    expect(tickIn(text("Now", "", "- [ ] a", "", "> - [ ] a"), "- [ ] a", 1)).toEqual({ content: text("Now", "", "- [x] a", "", "> - [ ] a") });
  });

  it("does not take a line of a code example for a task", () => {
    const fenced = "```md\n- [ ] one\n```\n";
    expect(tickIn(fenced, "- [ ] one", 1)).toEqual({ missing: "“one” is not in it as it was" });
    expect(tickIn("Text\n\n    - [ ] one\n", "- [ ] one", 1)).toHaveProperty("missing");
    // Nor does one stand in the way of the task there is.
    expect(tickIn(`${fenced}\n- [ ] one`, "- [ ] one", 1)).toEqual({ content: `${fenced}\n- [x] one` });
    expect(tickIn(`More\n\n${fenced}\n- [ ] one`, `${fenced}\n- [ ] one`, 5)).toEqual({ content: `More\n\n${fenced}\n- [x] one` });
  });
});

describe("setPoint", () => {
  const text = "## Api\n- [ ] Tests\n- [x] `docs/API.md` is **written**\n## Ui\n- [ ] Tests\n- Screens\n  - [ ] The board\n    and the drawer\n";
  it("lists the points, with what they are under", () => {
    expect(pointsOf(text)).toEqual([
      { text: "Tests", under: ["Api"], done: false },
      { text: "`docs/API.md` is **written**", under: ["Api"], done: true },
      { text: "Tests", under: ["Ui"], done: false },
      { text: "The board and the drawer", under: ["Ui", "Screens"], done: false },
    ]);
  });
  it("ticks and unticks the one with all the words, whatever their marks", () => {
    expect(setPoint(text, { text: "the board and the drawer", done: true })).toEqual({ content: text.replace("[ ] The board", "[x] The board") });
    expect(setPoint(text, { text: "- [x] docs/API.md is written", done: false })).toEqual({ content: text.replace("[x]", "[ ]") });
    expect(setPoint(text, { text: "docs/API.md is written", done: true })).toEqual({ content: text });
    expect(setPoint(text, { text: "Tests", under: "## ui", done: true })).toHaveProperty("missing");
    expect(setPoint(text, { text: "Tests", under: "ui", done: true })).toEqual({ content: text.replace("## Ui\n- [ ]", "## Ui\n- [x]") });
  });
  it("keeps what is in code, and reads every mark as the page does", () => {
    const code = "- [ ] Check `a*b` and `c_d`";
    expect(setPoint(code, { text: "Check ab and cd", done: true })).toHaveProperty("missing");
    for (const words of ["Check `a*b` and `c_d`", "check a*b and c_d"]) expect(setPoint(code, { text: words, done: true })).toHaveProperty("content");
    expect(setPoint("- [ ] __Tests__ [pass](http://x)", { text: "Tests pass", done: true })).toEqual({ content: "- [x] __Tests__ [pass](http://x)" });
    const linked = "- [ ] Read [the docs][docs]\n\n## See [it][docs]\n- [ ] x\n\n[docs]: https://example.com";
    for (const words of ["Read the docs", "Read [the docs][docs]"]) expect(setPoint(linked, { text: words, done: true })).toEqual({ content: linked.replace("[ ] Read", "[x] Read") });
    expect(setPoint(linked, { text: "x", under: "see it", done: true })).toHaveProperty("content");
    const image = "- [ ] ![](a.png)\n- [ ] real";
    for (const words of ["- [ ]", "[](b)", "![](zzz)"]) expect(setPoint(image, { text: words, done: true })).toHaveProperty("missing");
    expect(setPoint(image, { text: "![](a.png)", done: true })).toEqual({ content: image.replace("[ ] !", "[x] !") });
    expect(setPoint("- [ ] 1. foo", { text: "foo", done: true })).toHaveProperty("missing");
    // Of two alike, the one written so.
    expect(setPoint("- [ ] iOS\n- [ ] IOS", { text: "IOS", done: true })).toEqual({ content: "- [ ] iOS\n- [x] IOS" });
    expect(setPoint("- [ ] iOS\n- [ ] IOS", { text: "ios", done: true })).toHaveProperty("unsure");
  });
  it("counts lines as the parser does, whatever ends them", () => {
    expect(setPoint("a\r- [ ] x\n- [ ] y", { text: "x", done: true })).toEqual({ content: "a\r- [x] x\n- [ ] y" });
    expect(setPoint("a\r\n- [ ] x\r\n- [ ] y\r\n", { text: "y", done: true })).toEqual({ content: "a\r\n- [ ] x\r\n- [x] y\r\n" });
    expect(tickIn("a\r- [ ] x\n- [ ] y\nend", "a\r- [ ] x\n- [ ] y\nend", 2)).toEqual({ content: "a\r- [x] x\n- [ ] y\nend" });
    expect(toggleTask("a\r- [ ] x\n- [ ] y", 2)).toBe("a\r- [x] x\n- [ ] y");
  });
  it("refuses what is gone or not certain, and says what there is", () => {
    expect(setPoint(text, { text: "The board", done: true })).toEqual({ missing: "no point says “The board”; give all its words. Its points: “Tests”, “`docs/API.md` is **written**”, “Tests”, “The board and the drawer”" });
    expect(setPoint(text, { text: "Tests", done: true })).toEqual({ unsure: "2 points say “Tests”; say which with under: “Api”, “Ui”" });
    expect(setPoint("- [ ] a\n- [ ] a", { text: "a", done: true })).toEqual({ unsure: "2 points say “a”; reword one so that they differ" });
    expect(setPoint(text, { text: "Tests", under: "Apii", done: true })).toEqual({ missing: "“Tests” is not under “Apii”, but under “Api”, “Ui”" });
    // Told apart by what is further out, and one that is under nothing by itself.
    expect(setPoint("# A\n## Steps\n- [ ] a\n# B\n## Steps\n- [ ] a", { text: "a", done: true })).toEqual({ unsure: "2 points say “a”; say which with under: “A”, “B”" });
    expect(setPoint("- [ ] a\n# B\n- [ ] a", { text: "a", done: true })).toEqual({ unsure: "2 points say “a”; say which with under: “B”, or reword the other so that they differ" });
    expect(setPoint("Plain", { text: "a", done: true })).toEqual({ missing: "it has no checklist" });
  });
});

it("keeps the ticks made while a text was written", () => {
  const seen = "Do\n- [ ] one\n- [x] two\n- [ ] three";
  const now = "Do\n- [x] one\n- [ ] two\n- [x] three";
  expect(withTicksOf("Do it now\n\n- [ ] zero\n- [ ] one\n- [x] two", seen, now)).toBe("Do it now\n\n- [ ] zero\n- [x] one\n- [ ] two");
  expect(withTicksOf("- [ ] one\n- [ ] one", seen, now)).toBeNull();
  expect(withTicksOf("mine", seen, `${now}\nmore`)).toBeNull();
  expect(withTicksOf("mine", seen, seen)).toBe("mine");
  // Reworded on its second line, it is another point; and a mark in a code example is no tick.
  expect(withTicksOf("- [ ] Verify\n  new", "- [ ] Verify\n  old", "- [x] Verify\n  old")).toBe("- [ ] Verify\n  new");
  // Nor when what is below it changed, but a task there is a point of its own.
  for (const [was, is] of [["\n\n  old", "\n\n  new"], ["\n  - old", "\n  - new"]]) expect(withTicksOf(`- [ ] Verify${is}`, `- [ ] Verify${was}`, `- [x] Verify${was}`)).toBe(`- [ ] Verify${is}`);
  expect(withTicksOf("- [ ] Verify\n  - [ ] new", "- [ ] Verify\n  - [ ] old", "- [x] Verify\n  - [ ] old")).toBe("- [x] Verify\n  - [ ] new");
  expect(tickIn("- [ ] Verify\n  new", "- [ ] Verify\n  old", 1)).toEqual({ missing: "“Verify old” is not in it as it was" });
  const code = "- [ ] a\n\n```\n- [ ] b\n```";
  expect(withTicksOf("mine", code, code.replace("[ ] b", "[x] b"))).toBeNull();
});

it("finds the tasks the page draws a checkbox for", () => {
  const text = [
    "- [ ] plain", "* [x] star", "+ [X] plus", "", "1. [ ] number", "2) [ ] other list", "", "> - [ ] quoted", "> > 1. [x] twice quoted", "",
    "- parent", "  - [ ] nested", "    - [x] deeper", "", "      - [ ] code in an item?", "", "- [ ]", "- [ ] ", "- [ ]no space", "- [y] other mark", "- \\[ ] escaped", "- - [ ] two on a line", "",
    "<!--", "- [ ] in a comment", "-->", "", "<div>", "- [ ] in html", "</div>", "", "```", "- [ ] fenced", "```", "", "~~~md", "- [ ] tildes", "~~~", "", "Paragraph", "", "    - [ ] indented code", "",
    "Heading", "---", "- [ ] under it", "  lazy", "", "| a |", "| - |", "| - [ ] cell |", "", "- [ ] ```", "  - [ ] code in a task", "  ```",
  ].join("\n");
  const drawn: number[] = [];
  const li = ({ node, className, children }: { node?: { position?: { start: { line: number } } | undefined } | undefined; className?: string | undefined; children?: ReactNode }) => {
    const line = node!.position!.start.line;
    // One whose line the page cannot tick shows, and does nothing.
    if (className?.includes("task-list-item") && toggleTask(text, line) !== null) drawn.push(line - 1);
    return createElement("li", null, children);
  };
  renderToStaticMarkup(createElement(ReactMarkdown, { ...DOC_PLUGINS, components: { li }, children: text }));
  expect(drawn.length).toBeGreaterThan(9);
  expect(tasksOf(text).map((t) => t.at)).toEqual(drawn);
});
