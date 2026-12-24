// The checklists of a text in markdown. It has its own entry (@slate/core/ticks), so that the page ticks a task as the
// server does, without the rest of core.
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/** The little of mdast that tells where the tasks are. */
interface MdNode {
  type: string;
  depth?: number;
  checked?: boolean | null;
  value?: string;
  alt?: string | null;
  position?: { start: { line: number; offset?: number | undefined }; end: { line: number; offset?: number | undefined } } | undefined;
  children?: MdNode[];
}

export const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/** The lines as the parser counts them, each with what ends it, so that joined they are the text again. */
export const linesOf = (text: string): string[] => text.match(/[^\r\n]*(?:\r\n?|\n)|[^\r\n]+$/g) ?? [""];

/** The text read as the page reads it (remark-gfm is these two), so that what is a task here has a checkbox there. */
const parsed = (content: string): MdNode => fromMarkdown(content, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });

/** The words of a task's line. */
const taskText = (line: string): string => line.replace(TASK, "").trim();
const unticked = (line: string) => line.replace(TASK, (_, before: string, _mark: string, after: string) => `${before} ${after}`);

const squeezed = (words: string) => words.replace(/\s+/g, " ").trim();

const ITEM = /^[\s>]*(?:[-*+]|\d+[.)])\s+/;
/** Words as they are written, and as they are read on the page: without the marks of bold, code and links, what is in code as it is. */
interface Words {
  text: string;
  read: string;
}

/** What a part of a text says on the page. */
function said(node: MdNode, content: string): string {
  if (node.type === "break") return " ";
  return node.value ?? node.alt ?? node.children?.map((child) => said(child, content)).join("") ?? content.slice(node.position?.start.offset, node.position?.end.offset);
}

/** All the words of a list item's own text, on one line: its number or bullet may change with the items around it. */
function wordsOf(item: MdNode, lines: string[]): string {
  const from = item.position!.start.line - 1;
  const text = item.children?.[0];
  const to = text?.type === "paragraph" ? text.position!.end.line : from + 1;
  const [first, ...more] = lines.slice(from, to);
  return [TASK.test(first!) ? taskText(first!) : first!.replace(ITEM, ""), ...more.map((l) => l.replace(/^[\s>]*/, ""))].join(" ").replace(/\s+/g, " ").trim();
}

/** What else a list item says below its own words: paragraphs, code and plain items, but not the tasks in it, which are points of their own. */
function below(item: MdNode, content: string, lines: string[]): string {
  const parts = (item.children ?? []).slice(item.children?.[0]?.type === "paragraph" ? 1 : 0).flatMap((child) => {
    if (child.type !== "list") return [content.slice(child.position?.start.offset, child.position?.end.offset).replace(/^[\s>]+/gm, "")];
    return (child.children ?? []).filter((i) => typeof i.checked !== "boolean").map((i) => `${wordsOf(i, lines)} ${below(i, content, lines)}`);
  });
  return squeezed(parts.join(" "));
}

interface Task {
  at: number;
  /** All it says, with the quotes it is in; and with those of the headings and list items it is in. */
  own: string;
  within: string;
  words: Words;
  /** The headings and list items it is in, the nearest last. */
  under: Words[];
}

/** The tasks of a text by line (from 0): each with its own words, and those under the headings and list items it is in, whatever is ticked. */
export function tasksOf(content: string): Task[] {
  const lines = linesOf(content);
  const headings: { depth: number; text: string; words: Words }[] = [];
  const found: Task[] = [];
  const walk = (node: MdNode, items: string[], parents: Words[]) => {
    const at = (node.position?.start.line ?? 0) - 1;
    if (node.type === "heading") {
      while (headings.length > 0 && headings.at(-1)!.depth >= node.depth!) headings.pop();
      headings.push({ depth: node.depth!, text: lines[at]!.trim(), words: { text: lines[at]!.replace(/^[\s>]*#+\s+|\s+#+\s*$/g, "").trim(), read: squeezed(said(node, content)) } });
    }
    if (node.type !== "listItem") return node.children?.forEach((child) => walk(child, items, parents));
    const text = wordsOf(node, lines);
    const own = /^[\s>]*/.exec(lines[at]!)![0].replace(/\s/g, "") + text;
    const says = [own, below(node, content, lines)].join("\n");
    const first = node.children?.[0];
    const words = { text, read: first?.type === "paragraph" ? squeezed(said(first, content)) : text };
    if (typeof node.checked === "boolean" && TASK.test(lines[at]!)) {
      found.push({ at, own: says, within: JSON.stringify([headings.map((h) => h.text), items, says]), words, under: [...headings.map((h) => h.words), ...parents] });
    }
    node.children?.forEach((child) => walk(child, [...items, own], [...parents, words]));
  };
  walk(parsed(content), [], []);
  return found;
}

/** Whether two texts are the same but for the ticks of the tasks, those of `seen`: a mark in a code example is no tick. */
function onlyTicks(seen: string, now: string, tasks: Task[]): boolean {
  const [old, lines] = [linesOf(seen), linesOf(now)];
  const at = new Set(tasks.map((t) => t.at));
  return old.length === lines.length && old.every((l, i) => l === lines[i] || (at.has(i) && unticked(l) === unticked(lines[i]!)));
}

/**
 * The tick of the task on `line` (from 1) of `seen` made to `now`, that text as it is by then: the same text when the
 * task is so already. A task is known by its words when it is the only one of them in both texts, or under the same
 * headings and list items; or by its place when nothing but ticks changed. Otherwise `missing` says what of the task, in
 * words: it is not there, or it is not certain which it is.
 */
export function tickIn(now: string, seen: string, line: number): { content: string } | { missing: string } {
  const [old, lines] = [linesOf(seen), linesOf(now)];
  const [before, after] = [tasksOf(seen), tasksOf(now)];
  const task = before.find((t) => t.at === line - 1);
  const text = task?.words.text ?? taskText(old[line - 1] ?? "");
  if (!task) return { missing: `“${text}” is not in it` };
  const only = (by: "own" | "within") => {
    const found = after.filter((t) => t[by] === task[by]);
    return before.filter((t) => t[by] === task[by]).length === 1 && found.length === 1 ? found[0]!.at : null;
  };
  const place = onlyTicks(seen, now, before) ? line - 1 : (only("within") ?? only("own"));
  if (place === null) return { missing: after.some((t) => t.own === task.own) ? `it is not certain which task “${text}” is now` : `“${text}” is not in it as it was` };
  const mark = TASK.exec(old[line - 1]!)![2] === " " ? "x" : " ";
  if ((TASK.exec(lines[place]!)![2] === " ") === (mark === " ")) return { content: now };
  lines[place] = lines[place]!.replace(TASK, (_, start: string, _mark: string, end: string) => `${start}${mark}${end}`);
  return { content: lines.join("") };
}

/**
 * A text the user wrote from `seen`, with the ticks made meanwhile (`now`): one of a task they took out or reworded goes
 * with it. Null when more than ticks changed, or it is not certain which task a tick is of in theirs.
 */
export function withTicksOf(theirs: string, seen: string, now: string): string | null {
  const [old, lines, tasks] = [linesOf(seen), linesOf(now), tasksOf(seen)];
  if (!onlyTicks(seen, now, tasks)) return null;
  let out = theirs;
  for (const task of tasks) {
    const marked = (line: string) => TASK.exec(line)![2] !== " ";
    if (marked(old[task.at]!) === marked(lines[task.at]!)) continue;
    const next = tickIn(out, seen, task.at + 1);
    if ("content" in next) out = next.content;
    else if (tasksOf(out).some((t) => t.own === task.own)) return null;
  }
  return out;
}

export interface ChecklistProgress {
  done: number;
  total: number;
}

/** One point of a checklist: its words, the headings and list items it is under (the nearest last), and whether it is ticked. */
export interface ChecklistPoint {
  text: string;
  under: string[];
  done: boolean;
}

export function pointsOf(content: string): ChecklistPoint[] {
  const lines = linesOf(content);
  return tasksOf(content).map(({ at, words, under }) => ({ text: words.text, under: under.map((u) => u.text), done: TASK.exec(lines[at]!)![2] !== " " }));
}

/** What was asked for, whatever the case; its own marks are read too, after a word, so that a number or a dash it starts with makes no list. */
function says(there: Words, asked: string): boolean {
  const words = squeezed(asked.replace(TASK, ""));
  const read = squeezed(said(parsed(`x ${words}`), `x ${words}`)).slice(2);
  const [written, onPage, wanted, wantedRead] = [there.text, there.read, words, read].map((w) => w.toLowerCase());
  // What reads as nothing, such as an image alone, is known only as it is written.
  return wanted !== "" && (wanted === written || (onPage !== "" && (wanted === onPage || wantedRead === onPage)));
}

/** How many points a checklist has, and how many are ticked; null for a text without one. */
export function progressOf(content: string | null): ChecklistProgress | null {
  // Most texts have none, and are not parsed to learn it.
  if (!content || !/\[[ xX]\]/.test(content)) return null;
  const points = pointsOf(content);
  return points.length === 0 ? null : { done: points.filter((p) => p.done).length, total: points.length };
}

const quoted = (words: string[]) => words.map((w) => `“${w}”`).join(", ");

/**
 * The text with one point ticked, or unticked: the only one with all these words, `under` the heading or list item when
 * one is named. Otherwise `missing` or `unsure` says why, in words; nothing is guessed from a part of them.
 */
export function setPoint(content: string, point: { text: string; under?: string | undefined; done: boolean }): { content: string } | { missing: string } | { unsure: string } {
  const tasks = tasksOf(content);
  if (tasks.length === 0) return { missing: "it has no checklist" };
  const { under } = point;
  const named = tasks.filter((t) => says(t.words, point.text));
  let found = under === undefined ? named : named.filter((t) => t.under.some((u) => says(u, under)));
  // Of several alike, the one written exactly so.
  const exact = found.filter((t) => t.words.text === squeezed(point.text.replace(TASK, "")));
  if (exact.length === 1) found = exact;
  if (found.length === 0) {
    if (named.length > 0) {
      const places = [...new Set(named.flatMap((t) => t.under.map((u) => u.text)))];
      return { missing: `“${point.text}” is not under “${under}”, but ${places.length > 0 ? `under ${quoted(places)}` : "under no heading or list item"}` };
    }
    return { missing: `no point says “${point.text}”; give all its words. Its points: ${quoted(tasks.map((t) => t.words.text))}` };
  }
  if (found.length > 1) {
    // What only one of them is under names it, the nearest first.
    const places = found.flatMap((t) => t.under.map((u) => u.text).filter((u) => u !== "" && found.every((o) => o === t || !o.under.some((p) => says(p, u)))).slice(-1));
    const tell = [...(places.length > 0 ? [`say which with under: ${quoted(places)}`] : []), ...(places.length < found.length ? [`reword ${places.length > 0 ? "the other" : "one"} so that they differ`] : [])];
    return { unsure: `${found.length} points say “${point.text}”; ${tell.join(", or ")}` };
  }
  const lines = linesOf(content);
  const at = found[0]!.at;
  if ((TASK.exec(lines[at]!)![2] !== " ") !== point.done) lines[at] = lines[at]!.replace(TASK, (_, start: string, _mark: string, end: string) => `${start}${point.done ? "x" : " "}${end}`);
  return { content: lines.join("") };
}
