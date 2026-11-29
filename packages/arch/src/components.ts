/**
 * Components: the human-level grouping of the code that agents propose (the `/slate:arch` skill's explorers and synthesizer)
 * in `<outDir>/components.json`, next to the generated files and never mixed with them. Agents only propose; the fact graph
 * decides. `verifyComponents` keeps an edge only when facts.json has a fact edge between members of its two ends, and an
 * evidence reference only when it is on such a fact edge; `renderComponents` draws what survives as components.md.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { type ArchCommands, DEFAULT_COMMANDS } from "./config.js";
import type { EdgeKind, FactEdge, FactGraph, FactNode } from "./extract.js";
import { prettyJson } from "./json.js";
import { matchesAny } from "./sources.js";
import { mermaidId } from "./views.js";

export const COMPONENTS_JSON = "components.json";
export const COMPONENTS_MD = "components.md";

export interface Component {
  /** Stable id, unique in the file: lowercase letters, digits and `-`. */
  id: string;
  label: string;
  /** The workspace package (its package.json name) the component sits in, when it sits in one. */
  package?: string;
  /** One line: what the component does. */
  purpose: string;
  /** Repository-relative globs of the modules it is made of. */
  files: string[];
}

export interface ComponentEdge {
  /** A component id, or a fact node id (`surface:sqlite`, `external:hono`, `package:@x/y`) for what is outside the components. */
  from: string;
  to: string;
  /** One line: what `from` uses `to` for. */
  label: string;
  /** `path/to/file.ts:12` references; each must be on a fact edge that supports this edge. */
  evidence: string[];
}

export interface ComponentsDoc {
  schema: 1;
  /** facts.json's source hash when the file was last verified and written (informational). */
  facts?: string;
  components: Component[];
  edges: ComponentEdge[];
}

/** Fact edge kinds that can back a component edge. */
const KINDS = new Set<EdgeKind>(["imports", "http", "invokes", "uses"]);
const ID = /^[a-z][a-z0-9-]*$/;

export interface EdgeVerdict {
  edge: ComponentEdge;
  /** Supported by at least one fact edge. */
  supported: boolean;
  /** Why it is dropped, or what is wrong with its evidence. */
  problems: string[];
  /** The cited evidence that is on a supporting fact edge; when none is, the first evidence of the supporting facts. */
  evidence: string[];
  /** How many fact edges support it. */
  facts: number;
}

export interface ComponentsVerdict {
  /** Problems with the components themselves (ids, globs, overlaps); these are not fixed by dropping edges. */
  problems: string[];
  edges: EdgeVerdict[];
  /** Fact node ids each component stands for. */
  members: Map<string, Set<string>>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Parses and shape-checks components.json; throws with the path of the first bad value. */
export function parseComponents(text: string, file = COMPONENTS_JSON): ComponentsDoc {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: not JSON (${(err as Error).message})`);
  }
  const fail = (where: string, what: string): never => {
    throw new Error(`${file}: ${where} ${what}`);
  };
  if (!isObject(doc)) return fail("the document", "must be an object");
  if (doc.schema !== 1) fail("schema", "must be 1");
  if (!Array.isArray(doc.components)) fail("components", "must be an array");
  if (!Array.isArray(doc.edges)) fail("edges", "must be an array");
  (doc.components as unknown[]).forEach((c, i) => {
    const at = `components[${i}]`;
    if (!isObject(c)) return fail(at, "must be an object");
    for (const k of ["id", "label", "purpose"]) if (typeof c[k] !== "string" || !c[k]) fail(`${at}.${k}`, "must be a non-empty string");
    if (c.package !== undefined && typeof c.package !== "string") fail(`${at}.package`, "must be a string");
    if (!strings(c.files) || c.files.length === 0) fail(`${at}.files`, "must be a non-empty array of globs");
  });
  (doc.edges as unknown[]).forEach((e, i) => {
    const at = `edges[${i}]`;
    if (!isObject(e)) return fail(at, "must be an object");
    for (const k of ["from", "to", "label"]) if (typeof e[k] !== "string" || !e[k]) fail(`${at}.${k}`, "must be a non-empty string");
    if (!strings(e.evidence)) fail(`${at}.evidence`, "must be an array of file:line references");
  });
  return doc as unknown as ComponentsDoc;
}

/** Checks every component and edge against the fact graph. Never trusts the document's own claims. */
export function verifyComponents(doc: ComponentsDoc, facts: FactGraph): ComponentsVerdict {
  const problems: string[] = [];
  const modules = facts.nodes.filter((n) => n.kind === "module" && n.file);
  const byId = new Map(facts.nodes.map((n) => [n.id, n]));
  const members = new Map<string, Set<string>>();
  const claimedBy = new Map<string, string>();
  const packages = new Set(facts.nodes.filter((n) => n.kind === "package").map((n) => n.label));

  for (const c of doc.components) {
    if (!ID.test(c.id)) problems.push(`component ${c.id}: the id must be lowercase letters, digits and -`);
    if (members.has(c.id) || byId.has(c.id)) {
      problems.push(`component ${c.id}: the id is used twice`);
      continue;
    }
    if (c.package !== undefined && !packages.has(c.package)) problems.push(`component ${c.id}: package ${c.package} is not in facts.json`);
    const own = new Set<string>();
    for (const glob of c.files) {
      const hit = modules.filter((m) => matchesAny(m.file!, [glob]));
      if (hit.length === 0) problems.push(`component ${c.id}: ${glob} matches no module in facts.json`);
      for (const m of hit) own.add(m.id);
    }
    for (const id of own) {
      const m = byId.get(id)!;
      if (c.package !== undefined && m.package !== c.package) problems.push(`component ${c.id}: ${m.file} is in ${m.package ?? "no package"}, not ${c.package}`);
      const other = claimedBy.get(id);
      if (other) problems.push(`component ${c.id}: ${m.file} is also in component ${other}`);
      else claimedBy.set(id, c.id);
    }
    members.set(c.id, own);
  }

  const ends = (id: string): { ids: Set<string>; pkgs: Set<string> } | string => {
    const own = members.get(id);
    if (own) return { ids: own, pkgs: new Set([...own].map((m) => byId.get(m)?.package).filter((p): p is string => !!p)) };
    const node = byId.get(id);
    if (!node) return `${id} is neither a component nor a node of facts.json`;
    if (node.kind === "package") return { ids: new Set([id, ...modules.filter((m) => m.package === node.label).map((m) => m.id)]), pkgs: new Set([node.label]) };
    if (node.kind !== "surface" && node.kind !== "external") return `${id} is a ${node.kind}; name a component, surface, external or package`;
    return { ids: new Set([id]), pkgs: new Set() };
  };
  // an HTTP call is a fact edge to the package serving the route, so it reaches every component of that package; an import
  // by package name the compiler did not resolve to a module backs only an edge to the package itself (`package:<name>`)
  const reaches = (e: FactEdge, to: { ids: Set<string>; pkgs: Set<string> }) =>
    to.ids.has(e.to) || (e.kind === "http" && to.pkgs.has((byId.get(e.to) as FactNode | undefined)?.label ?? ""));

  const edges = doc.edges.map((edge): EdgeVerdict => {
    const a = ends(edge.from);
    const b = ends(edge.to);
    const bad = [a, b].filter((x): x is string => typeof x === "string");
    if (bad.length) return { edge, supported: false, problems: bad, evidence: [], facts: 0 };
    if (edge.from === edge.to) return { edge, supported: false, problems: ["an edge from a component to itself"], evidence: [], facts: 0 };
    const from = a as Exclude<typeof a, string>;
    const to = b as Exclude<typeof b, string>;
    if ([...from.ids].some((id) => to.ids.has(id))) return { edge, supported: false, problems: [`${edge.from} and ${edge.to} overlap (a component and its own package?)`], evidence: [], facts: 0 };
    const backing = facts.edges.filter((e) => KINDS.has(e.kind) && from.ids.has(e.from) && reaches(e, to));
    if (backing.length === 0) return { edge, supported: false, problems: [`no fact edge from ${edge.from} to ${edge.to} in facts.json`], evidence: [], facts: 0 };
    const known = new Set(backing.flatMap((e) => e.evidence));
    const cited = edge.evidence.filter((ev) => known.has(ev));
    const problems = edge.evidence.filter((ev) => !known.has(ev)).map((ev) => `evidence ${ev} is not on a fact edge from ${edge.from} to ${edge.to}`);
    if (edge.evidence.length === 0) problems.push("no evidence");
    const evidence = cited.length ? cited : [...new Set(backing.flatMap((e) => e.evidence))].sort().slice(0, 3);
    return { edge, supported: true, problems, evidence, facts: backing.length };
  });
  return { problems, edges, members };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The document as `verify --write` leaves it: unsupported edges dropped, evidence corrected, sorted, stamped with the facts hash. */
export function cleanComponents(doc: ComponentsDoc, verdict: ComponentsVerdict, facts: FactGraph): ComponentsDoc {
  const components = [...doc.components]
    .map((c) => ({ id: c.id, label: c.label, ...(c.package !== undefined ? { package: c.package } : {}), purpose: c.purpose, files: [...c.files] }))
    .sort((a, b) => cmp(a.package ?? "", b.package ?? "") || cmp(a.id, b.id));
  const edges = verdict.edges
    .filter((v) => v.supported)
    .map((v) => ({ from: v.edge.from, to: v.edge.to, label: v.edge.label, evidence: v.evidence }))
    .sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.label, b.label));
  return { schema: 1, facts: facts.sources.hash, components, edges };
}

export const serializeComponents = (doc: ComponentsDoc): string => prettyJson(doc);

/** Every problem `check` reports for components.json: component problems and every edge that is unsupported or miscited. */
export function componentProblems(verdict: ComponentsVerdict): string[] {
  return [
    ...verdict.problems,
    ...verdict.edges.flatMap((v) => v.problems.map((p) => `edge ${v.edge.from} -> ${v.edge.to}${v.supported ? "" : " (unsupported)"}: ${p}`)),
  ];
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;

/** components.md for a verified document (normally the cleaned one); deterministic, so `check` can compare it byte for byte. */
export function renderComponents(doc: ComponentsDoc, verdict: ComponentsVerdict, facts: FactGraph, outDir: string, commands: ArchCommands = DEFAULT_COMMANDS): string {
  const byId = new Map(facts.nodes.map((n) => [n.id, n]));
  const link = (file: string, line?: number) => `${posix.relative(outDir, file)}${line ? `#L${line}` : ""}`;
  const evLink = (ref: string) => {
    const i = ref.lastIndexOf(":");
    return `[${ref}](${link(ref.slice(0, i), Number(ref.slice(i + 1)))})`;
  };
  const firstFile = (id: string) => [...(verdict.members.get(id) ?? [])].map((m) => byId.get(m)!.file!).sort()[0];
  const nid = (id: string) => (verdict.members.has(id) ? mermaidId("c", id) : mermaidId("x", id));
  const kept = verdict.edges.filter((v) => v.supported);
  const outside = [...new Set(kept.flatMap((v) => [v.edge.from, v.edge.to]).filter((id) => !verdict.members.has(id)))].sort();
  const name = (id: string) => doc.components.find((c) => c.id === id)?.label ?? byId.get(id)?.label ?? id;

  const m: string[] = ["flowchart LR"];
  const groups = [...new Set(doc.components.map((c) => c.package ?? ""))].sort();
  for (const g of groups) {
    const inside = doc.components.filter((c) => (c.package ?? "") === g);
    const pad = g ? "    " : "  ";
    if (g) m.push(`  subgraph ${mermaidId("sg", g)}[${quote(g)}]`);
    for (const c of inside) m.push(`${pad}${nid(c.id)}[${quote(c.label)}]`);
    if (g) m.push("  end");
  }
  for (const id of outside) {
    const n = byId.get(id)!;
    const shape = n.kind === "surface" ? (n.attrs?.direction === "out" ? ["[(", ")]"] : ["([", "])"]) : ["[[", "]]"];
    m.push(`  ${nid(id)}${shape[0]}${quote(n.label)}${shape[1]}`);
  }
  for (const v of kept) m.push(`  ${nid(v.edge.from)} -->|${quote(v.edge.label)}| ${nid(v.edge.to)}`);
  for (const c of doc.components) {
    const f = firstFile(c.id);
    if (f) m.push(`  click ${nid(c.id)} "${link(f)}"`);
  }

  return [
    "# Components",
    "",
    `> Proposed by agents (the \`/slate:arch\` skill) in [${COMPONENTS_JSON}](${COMPONENTS_JSON}) and rendered by \`${commands.verify} --write\`; edit ${COMPONENTS_JSON}, not this file.`,
    `> Every edge is backed by a fact edge in [facts.json](facts.json); \`${commands.check}\` drops nothing but reports any edge the code no longer supports.`,
    "",
    "```mermaid",
    ...m,
    "```",
    "",
    "## Components",
    "",
    "| Component | Package | Purpose | Files |",
    "| --- | --- | --- | --- |",
    ...doc.components.map((c) => {
      const n = verdict.members.get(c.id)?.size ?? 0;
      return `| ${cell(c.label)} | ${c.package ? cell(c.package) : "-"} | ${cell(c.purpose)} | ${c.files.map((g) => `\`${g}\``).join(", ")} (${n} module${n === 1 ? "" : "s"}) |`;
    }),
    "",
    "## Edges",
    "",
    "| From | To | What | Facts | Evidence |",
    "| --- | --- | --- | --- | --- |",
    ...kept.map((v) => `| ${cell(name(v.edge.from))} | ${cell(name(v.edge.to))} | ${cell(v.edge.label)} | ${v.facts} | ${v.evidence.map(evLink).join(", ")} |`),
    "",
  ].join("\n");
}

export interface ComponentsFiles {
  json: string;
  md: string;
}

export const componentsPaths = (outDir: string): ComponentsFiles => ({ json: `${outDir}/${COMPONENTS_JSON}`, md: `${outDir}/${COMPONENTS_MD}` });

/** Problems `check` reports for the components files; empty when there is no components.json. */
export function checkComponents(root: string, outDir: string, facts: FactGraph, commands: ArchCommands, fix: string): { file: string; reason: string }[] {
  const paths = componentsPaths(outDir);
  if (!existsSync(join(root, paths.json))) return [];
  let doc: ComponentsDoc;
  try {
    doc = parseComponents(readFileSync(join(root, paths.json), "utf8"), paths.json);
  } catch (err) {
    return [{ file: paths.json, reason: (err as Error).message.replace(`${paths.json}: `, "") }];
  }
  const verdict = verifyComponents(doc, facts);
  const out = componentProblems(verdict).map((reason) => ({ file: paths.json, reason: `${reason}; ${fix}` }));
  if (out.length) return out;
  const md = existsSync(join(root, paths.md)) ? readFileSync(join(root, paths.md), "utf8") : undefined;
  if (md === undefined) out.push({ file: paths.md, reason: `missing; ${fix}` });
  else if (md !== renderComponents(doc, verdict, facts, outDir, commands)) out.push({ file: paths.md, reason: `differs from what ${COMPONENTS_JSON} renders (edited by hand?); ${fix}` });
  return out;
}
