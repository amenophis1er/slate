/**
 * Mermaid views generated from the fact graph. Grouping is deterministic (by package, by
 * directory, then promoting the most-imported modules) rather than an agent's judgement, so a
 * regeneration from the same facts is byte-identical. Every node a view draws names the fact
 * nodes it stands for (a selector), and every edge it draws aggregates fact edges between
 * those members; `validateView` re-checks both against facts.json.
 */
import { dirname, posix } from "node:path";
import { type ArchCommands, CONFIG_FILE, DEFAULT_COMMANDS } from "./config.js";
import type { EdgeKind, FactEdge, FactGraph, FactNode, NodeKind } from "./extract.js";

/** Which fact nodes a view node stands for. */
export interface Selector {
  /** These exact fact node ids. */
  ids?: string[];
  /** Fact nodes owned by this package (optionally narrowed by `kinds` and `dir`). */
  package?: string;
  kinds?: NodeKind[];
  /** Only nodes whose file sits directly in this directory. */
  dir?: string;
  exclude?: string[];
}

export function selects(sel: Selector, n: FactNode): boolean {
  if (sel.exclude?.includes(n.id)) return false;
  if (sel.ids?.includes(n.id)) return true;
  if (sel.package === undefined || n.package !== sel.package) return false;
  if (sel.kinds && !sel.kinds.includes(n.kind)) return false;
  if (sel.dir !== undefined && (!n.file || dirname(n.file) !== sel.dir)) return false;
  return true;
}

export type Shape = "box" | "stadium" | "cylinder";

export interface ViewNode {
  id: string;
  label: string;
  /** Second label line (counts). */
  detail?: string;
  shape: Shape;
  /** Repository-relative file or directory the node links to (with an optional `#Lnn`). */
  target: string;
  /** What the node is, for the table under the diagram. */
  what: string;
  selector: Selector;
  subgraph?: string;
}

export interface ViewEdge {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  /** Fact edge kinds aggregated into this edge. */
  kinds: EdgeKind[];
  facts: number;
  evidence: string;
}

export interface View {
  name: "system" | "packages";
  title: string;
  intro: string;
  direction: "LR" | "TB";
  subgraphs: { id: string; label: string }[];
  nodes: ViewNode[];
  edges: ViewEdge[];
  /** Edge kinds this view may draw; the validator rejects any other. */
  edgeKinds: EdgeKind[];
  grouping: string[];
  maxNodes: number;
}

const ENTRY_KINDS: [NodeKind, string, string][] = [
  ["cli-command", "CLI command", "CLI commands"],
  ["http-route", "HTTP route", "HTTP routes"],
  ["mcp-tool", "MCP tool", "MCP tools"],
  ["sse-event", "SSE event type", "SSE event types"],
  ["db-table", "table", "tables"],
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function mermaidId(prefix: string, raw: string): string {
  return `${prefix}_${raw.replace(/^@/, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function entryCounts(nodes: FactNode[]): string[] {
  return ENTRY_KINDS.map(([kind, one, many]) => [nodes.filter((n) => n.kind === kind).length, one, many] as const)
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => plural(n, one, many));
}

/** Aggregate fact edges onto view nodes; `category` splits edges between the same pair. */
function aggregate(
  facts: FactGraph,
  nodes: ViewNode[],
  kinds: EdgeKind[],
  category: (e: FactEdge) => string,
  label: (category: string, edges: FactEdge[]) => { label: string; dashed: boolean },
): ViewEdge[] {
  const owner = new Map<string, string>();
  for (const fn of facts.nodes) {
    const vn = nodes.find((v) => selects(v.selector, fn));
    if (vn) owner.set(fn.id, vn.id);
  }
  const groups = new Map<string, { from: string; to: string; category: string; edges: FactEdge[] }>();
  for (const e of facts.edges) {
    if (!kinds.includes(e.kind)) continue;
    const from = owner.get(e.from);
    const to = owner.get(e.to);
    if (!from || !to || from === to) continue;
    const c = category(e);
    const key = `${from}\0${to}\0${c}`;
    if (!groups.has(key)) groups.set(key, { from, to, category: c, edges: [] });
    groups.get(key)!.edges.push(e);
  }
  return [...groups.values()]
    .map((g) => ({
      from: g.from,
      to: g.to,
      ...label(g.category, g.edges),
      kinds: [...new Set(g.edges.map((e) => e.kind))].sort(),
      facts: g.edges.length,
      evidence: g.edges.map((e) => e.evidence[0]!).sort()[0]!,
    }))
    .sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.label, b.label));
}

const pkgDir = (n: FactNode) => String(n.attrs?.dir ?? dirname(n.file ?? "."));

export const SYSTEM_INTRO =
  "The workspace packages and the outside world they meet: the actors that drive the code and the resources it drives. Package edges come from package.json dependencies and module imports; surface edges from the imports and call sites listed in facts.json.";

export function systemView(facts: FactGraph, maxNodes: number, intro = SYSTEM_INTRO): View {
  const pkgs = facts.nodes.filter((n) => n.kind === "package");
  const nodes: ViewNode[] = pkgs.map((p) => {
    const owned = facts.nodes.filter((n) => n.package === p.label);
    const modules = owned.filter((n) => n.kind === "module").length;
    return {
      id: mermaidId("pkg", p.label),
      label: p.label,
      detail: [plural(modules, "module", "modules"), ...entryCounts(owned)].join(" · "),
      shape: "box",
      target: `${pkgDir(p)}/`,
      what: `workspace package in \`${pkgDir(p)}\``,
      selector: { package: p.label },
    };
  });
  for (const s of facts.nodes.filter((n) => n.kind === "surface")) {
    const ev = s.evidence[0]!;
    const i = ev.lastIndexOf(":");
    nodes.push({
      id: mermaidId("ext", s.id.slice("surface:".length)),
      label: s.label,
      shape: s.attrs?.direction === "out" ? "cylinder" : "stadium",
      target: `${ev.slice(0, i)}#L${ev.slice(i + 1)}`,
      what: s.attrs?.direction === "out" ? "external resource the code drives" : "external actor that drives the code",
      selector: { ids: [s.id] },
    });
  }
  const edgeKinds: EdgeKind[] = ["depends", "http", "imports", "invokes", "uses"];
  const edges = aggregate(
    facts,
    nodes,
    edgeKinds,
    (e) => (e.kind === "http" ? "http" : e.kind === "invokes" || e.kind === "uses" ? "surface" : "code"),
    (category, es) => {
      if (category === "http") {
        // paths without their query, and without the ones a shorter path already covers
        const paths = [...new Set(es.flatMap((e) => e.detail ?? []).map((d) => d.split("?")[0]!))].sort();
        return { label: `HTTP ${paths.filter((p) => !paths.some((q) => q !== p && p.startsWith(q))).join(", ")}`, dashed: false };
      }
      if (category === "surface") {
        const files = [...new Set(es.map((e) => posix.basename((e.kind === "invokes" ? e.to : e.from).replace(/^module:/, ""))))].sort();
        return { label: files.length > 3 ? plural(files.length, "module", "modules") : `via ${files.join(", ")}`, dashed: false };
      }
      const imports = es.filter((e) => e.kind === "imports");
      if (imports.length === 0) return { label: "package.json only", dashed: true };
      const typeOnly = imports.every((e) => e.typeOnly);
      return { label: `${typeOnly ? "type imports" : "imports"} ×${imports.length}`, dashed: typeOnly };
    },
  );
  return {
    name: "system",
    title: "System view",
    intro,
    direction: "LR",
    subgraphs: [],
    nodes,
    edges,
    edgeKinds,
    grouping: [
      "One node per workspace package; it stands for every module, migration and entry point the package owns.",
      `One node per external surface found in the code (the \`surfaces\` rules of \`${CONFIG_FILE}\`, or the defaults \`slate arch\` derives).`,
      "npm dependencies are left out; they are in facts.json as `external:` nodes.",
      "Edges between the same two nodes are merged per category (code, HTTP, surface); the label counts the module-level facts behind it.",
    ],
    maxNodes,
  };
}

export function packagesView(facts: FactGraph, maxNodes: number, intro?: string): View {
  const pkgs = facts.nodes.filter((n) => n.kind === "package");
  const modules = facts.nodes.filter((n) => n.kind === "module" && n.package && n.file);
  const groupOf = (n: FactNode) => `${n.package}\0${dirname(n.file!)}`;
  const groups = new Map<string, FactNode[]>();
  for (const m of modules) {
    if (!groups.has(groupOf(m))) groups.set(groupOf(m), []);
    groups.get(groupOf(m))!.push(m);
  }

  // fan-in from other groups decides which modules are "main" enough to get their own node
  const byId = new Map(modules.map((m) => [m.id, m]));
  const importers = new Map<string, Set<string>>();
  for (const e of facts.edges) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (e.kind !== "imports" || !from || !to || groupOf(from) === groupOf(to)) continue;
    if (!importers.has(to.id)) importers.set(to.id, new Set());
    importers.get(to.id)!.add(from.id);
  }
  const fanIn = (m: FactNode) => importers.get(m.id)?.size ?? 0;
  const remaining = new Map([...groups].map(([k, v]) => [k, v.length]));
  const promoted: FactNode[] = [];
  // entry-point modules first (they are where the outside world comes in), then by fan-in
  const declaring = new Set(facts.edges.filter((e) => e.kind === "declares" && byId.has(e.from)).map((e) => e.from));
  const candidates = [
    ...modules.filter((m) => declaring.has(m.id)).sort((a, b) => cmp(a.id, b.id)),
    ...modules.filter((m) => !declaring.has(m.id) && fanIn(m) > 0).sort((a, b) => fanIn(b) - fanIn(a) || cmp(a.id, b.id)),
  ];
  for (const m of candidates) {
    if (groups.size + promoted.length >= maxNodes) break;
    if (remaining.get(groupOf(m))! < 2) continue;
    promoted.push(m);
    remaining.set(groupOf(m), remaining.get(groupOf(m))! - 1);
  }
  const promotedIds = promoted.map((m) => m.id).sort();

  const declared = (memberIds: Set<string>) => {
    const ids = new Set(facts.edges.filter((e) => e.kind === "declares" && memberIds.has(e.from)).map((e) => e.to));
    return facts.nodes.filter((n) => ids.has(n.id));
  };
  const nodes: ViewNode[] = [];
  for (const p of pkgs) {
    const sg = mermaidId("sg", p.label);
    const base = pkgDir(p);
    const pkgGroups = [...groups.keys()].filter((k) => k.startsWith(`${p.label}\0`)).sort();
    for (const key of pkgGroups) {
      const dir = key.slice(key.indexOf("\0") + 1);
      const members = groups.get(key)!.filter((m) => !promotedIds.includes(m.id));
      const exclude = groups.get(key)!.filter((m) => promotedIds.includes(m.id)).map((m) => m.id);
      nodes.push({
        id: mermaidId("dir", dir),
        label: `${posix.relative(base, dir)}/`,
        detail: [plural(members.length, "module", "modules"), ...entryCounts(declared(new Set(members.map((m) => m.id))))].join(" · "),
        shape: "box",
        target: `${dir}/`,
        what: exclude.length ? `modules in \`${dir}\` other than the ones drawn on their own` : `modules in \`${dir}\``,
        selector: { package: p.label, kinds: ["module"], dir, ...(exclude.length ? { exclude } : {}) },
        subgraph: sg,
      });
    }
    for (const m of promoted.filter((x) => x.package === p.label).sort((a, b) => cmp(a.id, b.id))) {
      const entries = entryCounts(declared(new Set([m.id])));
      nodes.push({
        id: mermaidId("mod", m.file!),
        label: posix.relative(base, m.file!),
        detail: (entries.length ? entries : [`imported by ${plural(fanIn(m), "module", "modules")} elsewhere`]).join(" · "),
        shape: "box",
        target: m.file!,
        what: entries.length ? "module drawn on its own: it declares entry points" : "module drawn on its own: among the most imported from other directories",
        selector: { ids: [m.id] },
        subgraph: sg,
      });
    }
  }
  const edgeKinds: EdgeKind[] = ["imports"];
  const edges = aggregate(
    facts,
    nodes,
    edgeKinds,
    () => "imports",
    (_c, es) => {
      const typeOnly = es.every((e) => e.typeOnly);
      return { label: `${es.length}`, dashed: typeOnly };
    },
  );
  return {
    name: "packages",
    title: "Package view",
    intro:
      intro ??
      "The modules inside each package, grouped by directory, with the most imported modules drawn on their own. Edges are module imports (resolved by the TypeScript compiler); the label is the number of importing module pairs, and a dashed edge carries type-only imports.",
    direction: "LR",
    subgraphs: pkgs.map((p) => ({ id: mermaidId("sg", p.label), label: p.label })),
    nodes,
    edges,
    edgeKinds,
    grouping: [
      "One subgraph per workspace package, one node per source directory in it.",
      `While the view has fewer than ${maxNodes} nodes, modules are drawn on their own: first those that declare entry points (CLI commands, routes, MCP tools, event types), then those with the most importers from other directories (ties by path; only from directories that keep at least one other module).`,
      "Only imports between workspace modules are drawn; npm and node: imports are in facts.json. HTTP calls between packages are in the system view.",
      "This grouping is deterministic, not an agent's judgement: the same facts always give the same view.",
    ],
    maxNodes,
  };
}

/** What a view was generated from; the stale check recomputes it. */
export interface ViewSources {
  globs: string[];
  ignore: string[];
  /** Last commit touching these sources at generation time (informational). */
  commit: string | null;
  /** sha256 over the per-file hashes of the matching files; this decides staleness. */
  hash: string;
  files: number;
}

export interface ViewMeta {
  view: string;
  sources?: ViewSources;
  maxNodes: number;
  edgeKinds: EdgeKind[];
  nodes: Record<string, Selector>;
}

export const META_START = "<!-- arch:view";
export const META_END = "-->";

function relLink(fromDir: string, target: string): string {
  const [path, anchor] = target.split("#");
  const rel = posix.relative(fromDir, path!.replace(/\/$/, "")) + (path!.endsWith("/") ? "/" : "");
  return anchor ? `${rel}#${anchor}` : rel;
}

function shapeOf(n: ViewNode): string {
  const text = n.detail ? `${n.label}<br/>${n.detail}` : n.label;
  const q = `"${text.replace(/"/g, "'")}"`;
  return n.shape === "stadium" ? `([${q}])` : n.shape === "cylinder" ? `[(${q})]` : `[${q}]`;
}

/** The view as Markdown; `outDir` is where the file goes (repository-relative) so links resolve. */
export function renderView(view: View, outDir: string, sources?: ViewSources, commands: ArchCommands = DEFAULT_COMMANDS): string {
  const link = (t: string) => relLink(outDir, t);
  const m: string[] = [`flowchart ${view.direction}`];
  const loose = view.nodes.filter((n) => !n.subgraph);
  for (const sg of view.subgraphs) {
    const inside = view.nodes.filter((n) => n.subgraph === sg.id);
    if (!inside.length) continue;
    m.push(`  subgraph ${sg.id}["${sg.label}"]`);
    for (const n of inside) m.push(`    ${n.id}${shapeOf(n)}`);
    m.push("  end");
  }
  for (const n of loose) m.push(`  ${n.id}${shapeOf(n)}`);
  for (const e of view.edges) m.push(`  ${e.from} ${e.dashed ? "-.->" : "-->"}|"${e.label}"| ${e.to}`);
  for (const n of view.nodes) m.push(`  click ${n.id} "${link(n.target)}" "${n.target}"`);

  const nodeName = new Map(view.nodes.map((n) => [n.id, n.subgraph ? `${n.label} (${view.subgraphs.find((s) => s.id === n.subgraph)?.label})` : n.label]));
  const evLink = (ref: string) => {
    const i = ref.lastIndexOf(":");
    return `[${ref}](${link(ref.slice(0, i))}#L${ref.slice(i + 1)})`;
  };
  const meta: ViewMeta & Record<string, unknown> = {
    view: view.name,
    ...(sources ? { sources } : {}),
    maxNodes: view.maxNodes,
    edgeKinds: view.edgeKinds,
    nodes: Object.fromEntries(view.nodes.map((n) => [n.id, n.selector])),
  };
  return [
    `# ${view.title}`,
    "",
    `> Generated by \`${commands.generate}\` from [facts.json](facts.json); do not edit by hand.`,
    `> \`${commands.check}\` says whether it is current.`,
    ...(sources
      ? [
          `> Sources: ${sources.globs.map((g) => `\`${g}\``).join(", ")} (${sources.files} files, content hash \`${sources.hash.slice(0, 12)}\`${sources.commit ? `, last changed in ${sources.commit.slice(0, 7)}` : ""}).`,
        ]
      : []),
    "",
    view.intro,
    "",
    "```mermaid",
    ...m,
    "```",
    "",
    "## Nodes",
    "",
    "| Node | What | Links to |",
    "| --- | --- | --- |",
    ...view.nodes.map((n) => `| ${nodeName.get(n.id)}${n.detail ? ` (${n.detail})` : ""} | ${n.what} | [${n.target}](${link(n.target)}) |`),
    "",
    "## Edges",
    "",
    "| From | To | Label | Facts | First evidence |",
    "| --- | --- | --- | --- | --- |",
    ...view.edges.map((e) => `| ${nodeName.get(e.from)} | ${nodeName.get(e.to)} | ${e.label} | ${e.facts} × ${e.kinds.join(", ")} | ${evLink(e.evidence)} |`),
    "",
    "## Grouping",
    "",
    ...view.grouping.map((g) => `- ${g}`),
    "",
    META_START,
    JSON.stringify(meta, null, 2),
    META_END,
    "",
  ].join("\n");
}
