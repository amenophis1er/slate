import { type ReactNode, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, describe, it } from "vitest";
import { toggleTask } from "../src/doc";
import { DOC_PLUGINS } from "../src/docrender";
import { tasksOf, tickIn } from "../src/ticks";

describe("tickIn", () => {
  const text = (...lines: string[]) => lines.join("\n");
  it("ticks the task where it is by then, once", () => {
    expect(tickIn("- [ ] zero\n- [ ] one", "- [ ] one", 1)).toEqual({ content: "- [ ] zero\n- [x] one" });
    expect(tickIn("- [x] one", "- [ ] one\n- [ ] two", 1)).toEqual({ content: "- [x] one" });
    expect(tickIn("- [ ] one\nmore", "- [x] one", 1)).toEqual({ content: "- [ ] one\nmore" });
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
