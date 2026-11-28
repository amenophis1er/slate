/**
 * Checks a generated view against the fact graph, reading only the Markdown it produced: the
 * Mermaid block and the selector metadata. It does not trust the generator: every edge drawn
 * must have a fact edge between members of its two nodes, every node must link to a file that
 * exists, and the node count must stay within the view's limit.
 */
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import type { FactGraph } from "./extract.js";
import { META_END, META_START, type ViewMeta, selects } from "./views.js";

export interface ParsedMermaid {
  nodes: string[];
  subgraphs: string[];
  edges: { from: string; to: string }[];
  clicks: Map<string, string>;
}

const KEYWORDS = new Set(["flowchart", "graph", "subgraph", "end", "click", "classDef", "class", "style", "linkStyle", "direction"]);

export function parseMermaid(md: string): ParsedMermaid | undefined {
  const block = /```mermaid\n([\s\S]*?)\n```/.exec(md)?.[1];
  if (block === undefined) return undefined;
  const out: ParsedMermaid = { nodes: [], subgraphs: [], edges: [], clicks: new Map() };
  for (const raw of block.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("%%")) continue;
    const edge = /^(\w+)\s*(?:-->|-\.->|==>)\s*(?:\|[^|]*\|\s*)?(\w+)$/.exec(line);
    if (edge) {
      out.edges.push({ from: edge[1]!, to: edge[2]! });
      continue;
    }
    const click = /^click\s+(\w+)\s+(?:href\s+)?"([^"]+)"/.exec(line);
    if (click) {
      out.clicks.set(click[1]!, click[2]!);
      continue;
    }
    const sg = /^subgraph\s+(\w+)/.exec(line);
    if (sg) {
      out.subgraphs.push(sg[1]!);
      continue;
    }
    const node = /^(\w+)\s*[[({>]/.exec(line);
    if (node && !KEYWORDS.has(node[1]!)) out.nodes.push(node[1]!);
  }
  return out;
}

export function readMeta<T = ViewMeta>(md: string): T | undefined {
  const start = md.lastIndexOf(META_START);
  if (start < 0) return undefined;
  const end = md.indexOf(META_END, start);
  try {
    return JSON.parse(md.slice(start + META_START.length, end)) as T;
  } catch {
    return undefined;
  }
}

/**
 * Problems with a view, empty when it is sound. `viewPath` is repository-relative; with `root`
 * the click targets are checked on disk.
 */
export function validateView(md: string, viewPath: string, facts: FactGraph, root?: string): string[] {
  const problems: string[] = [];
  const mermaid = parseMermaid(md);
  const meta = readMeta(md);
  if (!mermaid) return ["no mermaid diagram"];
  if (!meta) return ["no arch:view metadata block"];

  if (mermaid.nodes.length > meta.maxNodes) problems.push(`${mermaid.nodes.length} nodes, more than the limit of ${meta.maxNodes}`);
  const declared = new Set(mermaid.nodes);
  const dupes = mermaid.nodes.filter((n, i) => mermaid.nodes.indexOf(n) !== i);
  if (dupes.length) problems.push(`nodes declared twice: ${[...new Set(dupes)].join(", ")}`);

  // membership: every node stands for at least one fact node, and no fact node for two view nodes
  const members = new Map<string, Set<string>>();
  const owner = new Map<string, string>();
  for (const id of mermaid.nodes) {
    const sel = meta.nodes[id];
    if (!sel) {
      problems.push(`node ${id} has no selector in the metadata`);
      continue;
    }
    const ids = new Set(facts.nodes.filter((n) => selects(sel, n)).map((n) => n.id));
    if (ids.size === 0) problems.push(`node ${id} stands for no node of the fact graph`);
    for (const f of ids) {
      if (owner.has(f)) problems.push(`fact node ${f} is drawn by both ${owner.get(f)} and ${id}`);
      else owner.set(f, id);
    }
    members.set(id, ids);
  }

  // links: every node clicks through to something that exists
  const viewDir = posix.dirname(viewPath);
  for (const id of mermaid.nodes) {
    const href = mermaid.clicks.get(id);
    if (!href) {
      problems.push(`node ${id} has no click link`);
      continue;
    }
    if (/^[a-z]+:/i.test(href) || href.startsWith("/")) problems.push(`node ${id} links to ${href}, which is not a relative link`);
    else if (root && !existsSync(join(root, posix.normalize(posix.join(viewDir, href.split("#")[0]!))))) problems.push(`node ${id} links to ${href}, which does not exist`);
  }
  for (const id of mermaid.clicks.keys()) if (!declared.has(id)) problems.push(`click on undeclared node ${id}`);

  // edges: each one drawn has a fact edge of an allowed kind between members of its ends
  const allowed = new Set(meta.edgeKinds);
  for (const { from, to } of mermaid.edges) {
    if (!declared.has(from) || !declared.has(to)) {
      problems.push(`edge ${from} --> ${to} has an undeclared end`);
      continue;
    }
    const a = members.get(from) ?? new Set<string>();
    const b = members.get(to) ?? new Set<string>();
    if (!facts.edges.some((e) => allowed.has(e.kind) && a.has(e.from) && b.has(e.to))) problems.push(`edge ${from} --> ${to} is not in the fact graph`);
  }
  return problems;
}
