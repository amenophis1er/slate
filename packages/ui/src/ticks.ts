import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { TASK } from "./doc";

/** The little of mdast that tells where the tasks are. */
interface MdNode {
  type: string;
  depth?: number;
  checked?: boolean | null;
  position?: { start: { line: number } };
  children?: MdNode[];
}

/** The text read as the page reads it, so that what is a task here has a checkbox there. */
function parsed(content: string): MdNode {
  let tree: MdNode = { type: "root" };
  const keep = () => (read: MdNode) => {
    tree = read;
    // Nothing is drawn of it.
    return { type: "root", children: [] } as MdNode;
  };
  Markdown({ children: content, remarkPlugins: [remarkGfm, keep] });
  return tree;
}

/** The words of a task's line. */
const taskText = (line: string): string => line.replace(TASK, "").trim();
const unticked = (line: string) => line.replace(TASK, (_, before: string, _mark: string, after: string) => `${before} ${after}`);

const ITEM = /^[\s>]*(?:[-*+]|\d+[.)])\s+/;
/** The words of a list item, a task or not, with the quotes it is in: its number or bullet may change with the items around it. */
const itemText = (line: string) => (/^[\s>]*/.exec(line)![0].replace(/\s/g, "") + (TASK.test(line) ? taskText(line) : line.replace(ITEM, "").trim()));

/** The tasks of a text by line (from 0): each with its own words, and those under the headings and list items it is in, whatever is ticked. */
export function tasksOf(content: string): { at: number; own: string; within: string }[] {
  const lines = content.split("\n");
  const headings: { depth: number; text: string }[] = [];
  const found: { at: number; own: string; within: string }[] = [];
  const walk = (node: MdNode, items: string[]) => {
    const at = (node.position?.start.line ?? 0) - 1;
    if (node.type === "heading") {
      while (headings.length > 0 && headings.at(-1)!.depth >= node.depth!) headings.pop();
      headings.push({ depth: node.depth!, text: lines[at]!.trim() });
    }
    if (node.type !== "listItem") return node.children?.forEach((child) => walk(child, items));
    const own = itemText(lines[at]!);
    if (typeof node.checked === "boolean" && TASK.test(lines[at]!)) found.push({ at, own, within: JSON.stringify([headings.map((h) => h.text), items, own]) });
    node.children?.forEach((child) => walk(child, [...items, own]));
  };
  walk(parsed(content), []);
  return found;
}

/**
 * The tick of the task on `line` (from 1) of `seen` made to `now`, that text as it is by then: the same text when the
 * task is so already. A task is known by its words when it is the only one of them in both texts, or under the same
 * headings and list items; or by its place when nothing but ticks changed. Otherwise `missing` says what of the task, in
 * words: it is not there, or it is not certain which it is.
 */
export function tickIn(now: string, seen: string, line: number): { content: string } | { missing: string } {
  const [old, lines] = [seen.split("\n"), now.split("\n")];
  const [before, after] = [tasksOf(seen), tasksOf(now)];
  const task = before.find((t) => t.at === line - 1);
  const text = taskText(old[line - 1] ?? "");
  if (!task) return { missing: `“${text}” is not in it` };
  const only = (by: "own" | "within") => {
    const found = after.filter((t) => t[by] === task[by]);
    return before.filter((t) => t[by] === task[by]).length === 1 && found.length === 1 ? found[0]!.at : null;
  };
  const place = old.length === lines.length && old.every((l, i) => unticked(l) === unticked(lines[i]!)) ? line - 1 : (only("within") ?? only("own"));
  if (place === null) return { missing: after.some((t) => t.own === task.own) ? `it is not certain which task “${text}” is now` : `“${text}” is not in it as it was` };
  const mark = TASK.exec(old[line - 1]!)![2] === " " ? "x" : " ";
  if ((TASK.exec(lines[place]!)![2] === " ") === (mark === " ")) return { content: now };
  lines[place] = lines[place]!.replace(TASK, (_, start: string, _mark: string, end: string) => `${start}${mark}${end}`);
  return { content: lines.join("\n") };
}
