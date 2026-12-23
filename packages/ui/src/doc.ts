/** One heading of a document's outline. */
export interface OutlineEntry {
  id: string;
  /** 1 to 3: the heading's depth, with the document's shallowest heading as 1. */
  level: number;
  text: string;
}

/**
 * An id for a heading, as GitHub makes them (lower case, spaces to dashes, punctuation dropped), so a link a writer
 * made by hand (`#open-questions`) lands. `taken` holds the ids already given: a repeat gets `-1`, `-2`.
 */
export function slug(text: string, taken: Set<string>): string {
  const base =
    text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s+/g, "-") || "section";
  let id = base;
  for (let n = 1; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** The outline of headings as read from the page: their levels made to start at 1, deeper than 3 left out. */
export function outlineOf(headings: { id: string; depth: number; text: string }[]): OutlineEntry[] {
  if (headings.length === 0) return [];
  const top = Math.min(...headings.map((h) => h.depth));
  return headings.map((h) => ({ id: h.id, level: h.depth - top + 1, text: h.text.trim() })).filter((h) => h.level <= 3 && h.text !== "");
}

export const TASK = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

/**
 * The markdown with the task on `line` (from 1) ticked or unticked; null when that line is not a task. The line comes
 * from where the rendered checkbox's list item starts in the source.
 */
export function toggleTask(content: string, line: number): string | null {
  const lines = content.split("\n");
  const at = lines[line - 1];
  if (at === undefined || !TASK.test(at)) return null;
  lines[line - 1] = at.replace(TASK, (_, before: string, mark: string, after: string) => `${before}${mark === " " ? "x" : " "}${after}`);
  return lines.join("\n");
}

/** The line (from 1) of the first text in the markdown: where a heading that repeats the title would be. */
export function firstLine(content: string): number {
  const lines = content.split("\n");
  const at = lines.findIndex((l) => l.trim() !== "");
  return at < 0 ? 1 : at + 1;
}

const MERMAID = /^\s*(?:(?:flowchart|graph)\s+(?:TB|TD|BT|LR|RL)\b|(?:sequenceDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|erDiagram|gantt|journey|mindmap|timeline|gitGraph|quadrantChart|pie)\b)/;

/**
 * Whether a code block written without a language is a Mermaid diagram: its first line opens one (`flowchart TD`,
 * `sequenceDiagram`, ...). People paste diagrams without the `mermaid` tag and expect them drawn.
 */
export function looksLikeMermaid(code: string): boolean {
  return MERMAID.test(code.replace(/^(?:\s*%%[^\n]*\n)+/, ""));
}

export const CALLOUTS = ["note", "tip", "important", "warning", "caution"] as const;
export type Callout = (typeof CALLOUTS)[number];
const CALLOUT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i;

/** The little of mdast the callout plugin touches. */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> };
}

/**
 * GitHub's alerts: a quote that opens with `[!NOTE]` (or TIP, IMPORTANT, WARNING, CAUTION) on a line of its own is a
 * callout of that kind. The marker is taken out and the quote is tagged `data-callout` (as the hast property `dataCallout`, the name sanitizing knows it by).
 */
export function remarkCallouts() {
  const walk = (node: MdNode) => {
    if (node.type === "blockquote") {
      const first = node.children?.[0]?.type === "paragraph" ? node.children[0].children?.[0] : undefined;
      const found = first?.type === "text" && first.value !== undefined ? CALLOUT.exec(first.value) : null;
      if (first && found) {
        first.value = first.value!.slice(found[0].length);
        node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataCallout: found[1]!.toLowerCase() } };
      }
    }
    node.children?.forEach(walk);
  };
  return (tree: MdNode) => walk(tree);
}
