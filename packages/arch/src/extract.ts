/**
 * The fact extractor: a deterministic, LLM-free walk over the repository that produces the
 * architecture fact graph. Modules are parsed and their imports resolved with the TypeScript
 * compiler API (TypeScript 7's `typescript/unstable/sync`, which drives the native compiler);
 * package manifests and SQL migrations are read as text. Every node and edge carries the
 * file:line it was read from.
 */
import { readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import {
  type Node,
  type SourceFile,
  SyntaxKind,
  computeLineStarts,
  isCallExpression,
  isCaseClause,
  isConditionalExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportTypeNode,
  isLiteralTypeNode,
  isNamedImports,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTemplateExpression,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isUnionTypeNode,
} from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";
import type { ArchConfig } from "./config.js";
import { type RelPath, aggregateHash, hashFiles, lastCommit, listFiles } from "./sources.js";

export interface Evidence {
  file: RelPath;
  line: number;
}

/** Evidence as it is written to facts.json: `path/to/file.ts:12`. */
export type EvidenceRef = string;

export const formatEvidence = (e: Evidence): EvidenceRef => `${e.file}:${e.line}`;

export function parseEvidence(ref: EvidenceRef): Evidence {
  const i = ref.lastIndexOf(":");
  return { file: ref.slice(0, i), line: Number(ref.slice(i + 1)) };
}

export type NodeKind = "package" | "module" | "migration" | "external" | "surface" | "cli-command" | "http-route" | "mcp-tool" | "sse-event" | "db-table";

export type EdgeKind =
  /** package → module/migration it contains */
  | "contains"
  /** module → module | package | external it imports */
  | "imports"
  /** package → workspace package it lists in package.json */
  | "depends"
  /** module/migration → entry point (command, route, tool, event, table) it defines */
  | "declares"
  /** module → package whose HTTP routes it calls (fetch / EventSource with a matching path) */
  | "http"
  /** surface → module: an outside actor drives the module */
  | "invokes"
  /** module → surface: the module drives an outside resource */
  | "uses";

export interface FactNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** Owning workspace package (package name), when there is one. */
  package?: string;
  /** Primary file of the node. */
  file?: RelPath;
  attrs?: Record<string, string | number | boolean>;
  evidence: EvidenceRef[];
}

export interface FactEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** imports: the specifiers used; http: the URL paths called. */
  detail?: string[];
  /** imports: every occurrence is type-only (`import type`, `typeof import()`). */
  typeOnly?: boolean;
  /** imports: at least one occurrence is a dynamic `import()`. */
  dynamic?: boolean;
  /** depends: the package.json section. */
  section?: string;
  evidence: EvidenceRef[];
}

type Raw<T> = Omit<T, "evidence"> & { evidence: Evidence[] };

export interface SourceRecord {
  globs: string[];
  ignore: string[];
  /** Last commit touching the sources at generation time (informational). */
  commit: string | null;
  /** sha256 over the per-file hashes; this is what decides staleness. */
  hash: string;
  files: Record<RelPath, string>;
}

export interface FactGraph {
  schema: 1;
  generator: "@slate/arch";
  sources: SourceRecord;
  counts: { nodes: Record<string, number>; edges: Record<string, number> };
  nodes: FactNode[];
  edges: FactEdge[];
  /** Relative imports the compiler could not resolve to a module in the graph. */
  unresolved: { file: RelPath; line: number; specifier: string }[];
}

interface Pkg {
  name: string;
  dir: RelPath;
  manifest: RelPath;
}

const METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const DEP_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

export const moduleId = (file: RelPath) => `module:${file}`;
export const packageId = (name: string) => `package:${name}`;

export function sourceGlobs(config: ArchConfig): string[] {
  return [...config.packages.map((p) => `${p}/package.json`), ...config.modules, ...config.migrations, ...config.extraSources];
}

function lines(text: string): string[] {
  return text.split(/\r?\n/);
}

function sortEvidence(ev: Evidence[]): Evidence[] {
  const seen = new Set<string>();
  return ev
    .filter((e) => {
      const k = `${e.file}:${e.line}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

/** Line (1-based) of a regex match in a text, from a starting line index. */
function findLine(text: string, re: RegExp, from = 0): number | undefined {
  const ls = lines(text);
  for (let i = from; i < ls.length; i++) if (re.test(ls[i]!)) return i + 1;
  return undefined;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The npm package (or `node:` builtin) a bare specifier names. */
export function externalName(spec: string): string {
  if (spec.startsWith("node:")) return spec;
  const parts = spec.split("/");
  const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  return isBuiltin(name) ? `node:${name}` : name;
}

class Graph {
  nodes = new Map<string, Raw<FactNode>>();
  edges = new Map<string, Raw<FactEdge>>();

  node(n: Raw<FactNode>): Raw<FactNode> {
    const existing = this.nodes.get(n.id);
    if (existing) {
      existing.evidence.push(...n.evidence);
      return existing;
    }
    this.nodes.set(n.id, n);
    return n;
  }

  edge(e: Raw<FactEdge>): Raw<FactEdge> {
    const key = `${e.from}\0${e.to}\0${e.kind}`;
    const existing = this.edges.get(key);
    if (!existing) {
      this.edges.set(key, { ...e, evidence: [...e.evidence], ...(e.detail ? { detail: [...e.detail] } : {}) });
      return this.edges.get(key)!;
    }
    existing.evidence.push(...e.evidence);
    if (e.detail) existing.detail = [...new Set([...(existing.detail ?? []), ...e.detail])];
    if (existing.typeOnly && !e.typeOnly) delete existing.typeOnly;
    if (e.dynamic) existing.dynamic = true;
    return existing;
  }
}

interface ImportSite {
  spec: string;
  node: Node;
  line: number;
  typeOnly: boolean;
  dynamic: boolean;
}

interface ParsedModule {
  file: RelPath;
  sf: SourceFile;
  lineOf: (node: Node) => number;
  imports: ImportSite[];
  resolved: (string | undefined)[];
}

function lineFinder(sf: SourceFile): (node: Node) => number {
  const starts = computeLineStarts(sf.text);
  return (node) => {
    const pos = node.getStart(sf);
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function walk(node: Node, visit: (n: Node) => void) {
  visit(node);
  node.forEachChild((child) => {
    walk(child, visit);
    return undefined;
  });
}

function stringValue(node: Node | undefined): string | undefined {
  if (!node) return undefined;
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

/**
 * The URL paths a fetch/EventSource argument can take: literals, template literals
 * (`/api${path}` → prefix "/api"; `${base}/api${p}` → prefix "/api", a leading substitution
 * being the origin) and both branches of a conditional.
 */
function urlCandidates(arg: Node | undefined): { path: string; prefixOnly: boolean }[] {
  if (!arg) return [];
  if (isConditionalExpression(arg)) return [...urlCandidates(arg.whenTrue), ...urlCandidates(arg.whenFalse)];
  let path = stringValue(arg);
  let prefixOnly = false;
  if (path === undefined && isTemplateExpression(arg)) {
    path = arg.head.text || arg.templateSpans[0]?.literal.text;
    prefixOnly = arg.head.text ? true : arg.templateSpans.length > 1;
  }
  return path?.startsWith("/") ? [{ path, prefixOnly }] : [];
}

function collectImports(sf: SourceFile, lineOf: (n: Node) => number): ImportSite[] {
  const sites: ImportSite[] = [];
  // the evidence line is where the statement starts, not where a multi-line import ends
  const add = (specNode: Node | undefined, at: Node, typeOnly: boolean, dynamic: boolean) => {
    const spec = stringValue(specNode);
    if (spec === undefined || !specNode) return;
    sites.push({ spec, node: specNode, line: lineOf(at), typeOnly, dynamic });
  };
  walk(sf, (n) => {
    if (isImportDeclaration(n)) {
      const clause = n.importClause;
      const named = clause?.namedBindings;
      const allTypeSpecifiers = !!named && isNamedImports(named) && named.elements.length > 0 && !clause?.name && named.elements.every((e) => e.isTypeOnly);
      add(n.moduleSpecifier, n, clause?.phaseModifier === SyntaxKind.TypeKeyword || allTypeSpecifiers, false);
    } else if (isExportDeclaration(n)) {
      add(n.moduleSpecifier, n, n.isTypeOnly, false);
    } else if (isCallExpression(n) && n.expression.kind === SyntaxKind.ImportKeyword) {
      add(n.arguments[0], n, false, true);
    } else if (isImportTypeNode(n) && isLiteralTypeNode(n.argument)) {
      add(n.argument.literal, n, true, false);
    }
  });
  return sites;
}

function readPackages(root: string, config: ArchConfig): Pkg[] {
  const manifests = listFiles(root, config.packages.map((p) => `${p}/package.json`), config.ignore);
  return manifests
    .map((manifest) => {
      const json = JSON.parse(readFileSync(join(root, manifest), "utf8")) as { name?: string };
      return { name: json.name ?? dirname(manifest), dir: dirname(manifest), manifest };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function packageOf(pkgs: Pkg[], file: RelPath): Pkg | undefined {
  return pkgs.filter((p) => file.startsWith(`${p.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
}

export function extractFacts(root: string, config: ArchConfig): FactGraph {
  root = realpathSync(resolve(root)); // the compiler reports real paths (symlinks resolved)
  const g = new Graph();
  const unresolved: FactGraph["unresolved"] = [];
  const pkgs = readPackages(root, config);
  const pkgByName = new Map(pkgs.map((p) => [p.name, p]));

  // --- packages and their workspace dependencies (package.json)
  for (const p of pkgs) {
    const text = readFileSync(join(root, p.manifest), "utf8");
    g.node({
      id: packageId(p.name),
      kind: "package",
      label: p.name,
      package: p.name,
      file: p.manifest,
      attrs: { dir: p.dir },
      evidence: [{ file: p.manifest, line: findLine(text, /^\s*"name"\s*:/) ?? 1 }],
    });
    const json = JSON.parse(text) as Record<string, unknown>;
    for (const section of DEP_SECTIONS) {
      const deps = json[section] as Record<string, string> | undefined;
      if (!deps) continue;
      const sectionLine = findLine(text, new RegExp(`^\\s*"${section}"\\s*:`)) ?? 1;
      for (const dep of Object.keys(deps).sort()) {
        if (!pkgByName.has(dep)) continue;
        const line = findLine(text, new RegExp(`^\\s*"${escapeRe(dep)}"\\s*:`), sectionLine) ?? sectionLine;
        g.edge({ from: packageId(p.name), to: packageId(dep), kind: "depends", section, evidence: [{ file: p.manifest, line }] });
      }
    }
  }

  // --- modules: parse with the compiler, resolve every import through the checker
  const moduleFiles = listFiles(root, config.modules, config.ignore);
  const byLowerAbs = new Map(moduleFiles.map((f) => [join(root, f).toLowerCase(), f]));
  const parsed = new Map<RelPath, ParsedModule>();
  const api = new API({ cwd: root });
  try {
    const abs = moduleFiles.map((f) => join(root, f));
    const snapshot = api.updateSnapshot({ openFiles: abs });
    for (const file of moduleFiles) {
      const absFile = join(root, file);
      const project = snapshot.getDefaultProjectForFile(absFile);
      const sf = project?.program.getSourceFile(absFile);
      if (!project || !sf) throw new Error(`the compiler did not load ${file}`);
      const lineOf = lineFinder(sf);
      const imports = collectImports(sf, lineOf);
      const symbols = imports.length ? project.checker.getSymbolAtLocation(imports.map((i) => i.node)) : [];
      const resolved = symbols.map((s) => {
        const decl = s?.declarations?.[0];
        return decl ? byLowerAbs.get(String(decl.path).toLowerCase()) : undefined;
      });
      parsed.set(file, { file, sf, lineOf, imports, resolved });
    }
  } finally {
    api.close();
  }

  for (const file of moduleFiles) {
    const pkg = packageOf(pkgs, file);
    g.node({ id: moduleId(file), kind: "module", label: file, ...(pkg ? { package: pkg.name } : {}), file, evidence: [{ file, line: 1 }] });
    if (pkg) g.edge({ from: packageId(pkg.name), to: moduleId(file), kind: "contains", evidence: [{ file, line: 1 }] });
  }

  for (const m of parsed.values()) {
    m.imports.forEach((site, i) => {
      const target = m.resolved[i];
      const ev = [{ file: m.file, line: site.line }];
      const flags = { detail: [site.spec], ...(site.typeOnly ? { typeOnly: true } : {}), ...(site.dynamic ? { dynamic: true } : {}) };
      if (target) {
        g.edge({ from: moduleId(m.file), to: moduleId(target), kind: "imports", ...flags, evidence: ev });
        return;
      }
      if (site.spec.startsWith(".")) {
        // stylesheets and other assets are not modules; everything else must resolve
        if (/\.(css|scss|svg|png|jpe?g|gif|webp|woff2?|json)$/.test(site.spec)) return;
        unresolved.push({ file: m.file, line: site.line, specifier: site.spec });
        return;
      }
      const ws = pkgs.find((p) => site.spec === p.name || site.spec.startsWith(`${p.name}/`));
      if (ws) {
        g.edge({ from: moduleId(m.file), to: packageId(ws.name), kind: "imports", ...flags, evidence: ev });
        return;
      }
      const name = externalName(site.spec);
      g.node({ id: `external:${name}`, kind: "external", label: name, evidence: [...ev] });
      g.edge({ from: moduleId(m.file), to: `external:${name}`, kind: "imports", ...flags, evidence: ev });
    });
  }

  // --- entry points
  const moduleOf = (file: RelPath) => parsed.get(file);
  const declare = (owner: string, node: Raw<FactNode>) => {
    g.node(node);
    g.edge({ from: owner, to: node.id, kind: "declares", evidence: [...node.evidence] });
  };
  const pkgName = (file: RelPath) => packageOf(pkgs, file)?.name;
  const withPkg = (file: RelPath) => (pkgName(file) ? { package: pkgName(file)! } : {});

  const cli = config.entries.cli;
  const cliMod = cli && moduleOf(cli.file);
  if (cli && cliMod) {
    const names: { name: string; line: number }[] = [];
    for (const st of cliMod.sf.statements) {
      if (!isTypeAliasDeclaration(st) || st.name.text !== cli.typeName || !isUnionTypeNode(st.type)) continue;
      for (const member of st.type.types) {
        if (!isTypeLiteralNode(member)) continue;
        for (const prop of member.members) {
          if (!isPropertySignatureDeclaration(prop) || !isIdentifier(prop.name) || prop.name.text !== "name" || !prop.type || !isLiteralTypeNode(prop.type)) continue;
          const value = stringValue(prop.type.literal);
          if (value !== undefined) names.push({ name: value, line: cliMod.lineOf(prop.type.literal) });
        }
      }
    }
    const dispatch = new Map<string, number>();
    const dispatchMod = cli.dispatchFile ? moduleOf(cli.dispatchFile) : undefined;
    if (dispatchMod) {
      walk(dispatchMod.sf, (n) => {
        const v = isCaseClause(n) ? stringValue(n.expression) : undefined;
        if (v !== undefined && !dispatch.has(v)) dispatch.set(v, dispatchMod.lineOf(n));
      });
    }
    for (const { name, line } of names) {
      const ev: Evidence[] = [{ file: cli.file, line }];
      const handled = dispatch.get(name);
      if (handled !== undefined && cli.dispatchFile) ev.push({ file: cli.dispatchFile, line: handled });
      declare(moduleId(cli.file), { id: `cli:${name}`, kind: "cli-command", label: name, ...withPkg(cli.file), file: cli.file, evidence: ev });
    }
  }

  const routes: { path: string; pkg: string | undefined }[] = [];
  for (const src of config.entries.routes) {
    const mod = moduleOf(src.file);
    if (!mod) continue;
    walk(mod.sf, (n) => {
      if (!isCallExpression(n) || !isPropertyAccessExpression(n.expression)) return;
      const recv = n.expression.expression;
      const method = isIdentifier(n.expression.name) ? n.expression.name.text : undefined;
      if (!isIdentifier(recv) || recv.text !== src.receiver || !method || !METHODS.has(method)) return;
      const path = stringValue(n.arguments[0]);
      if (path === undefined || path.includes("*")) return;
      const full = path === "/" && src.prefix ? src.prefix : `${src.prefix}${path}`;
      const label = `${method.toUpperCase()} ${full}`;
      routes.push({ path: full, pkg: pkgName(src.file) });
      declare(moduleId(src.file), {
        id: `route:${label}`,
        kind: "http-route",
        label,
        ...withPkg(src.file),
        file: src.file,
        attrs: { method: method.toUpperCase(), path: full },
        evidence: [{ file: src.file, line: mod.lineOf(n) }],
      });
    });
  }

  const tools = config.entries.mcpTools;
  const toolsMod = tools && moduleOf(tools.file);
  if (tools && toolsMod) {
    walk(toolsMod.sf, (n) => {
      if (!isCallExpression(n) || !isIdentifier(n.expression) || n.expression.text !== tools.callee) return;
      const name = stringValue(n.arguments[0]);
      if (name === undefined) return;
      declare(moduleId(tools.file), { id: `mcp:${name}`, kind: "mcp-tool", label: name, ...withPkg(tools.file), file: tools.file, evidence: [{ file: tools.file, line: toolsMod.lineOf(n.arguments[0]!) }] });
    });
  }

  const events = config.entries.events;
  const eventsMod = events && moduleOf(events.file);
  if (events && eventsMod) {
    for (const st of eventsMod.sf.statements) {
      if (!isTypeAliasDeclaration(st) || st.name.text !== events.typeName) continue;
      const members = isUnionTypeNode(st.type) ? st.type.types : [st.type];
      for (const t of members) {
        const value = isLiteralTypeNode(t) ? stringValue(t.literal) : undefined;
        if (value === undefined) continue;
        declare(moduleId(events.file), { id: `event:${value}`, kind: "sse-event", label: value, ...withPkg(events.file), file: events.file, evidence: [{ file: events.file, line: eventsMod.lineOf(t) }] });
      }
    }
  }

  for (const file of listFiles(root, config.migrations, config.ignore)) {
    const pkg = packageOf(pkgs, file);
    const id = `migration:${file}`;
    g.node({ id, kind: "migration", label: file, ...(pkg ? { package: pkg.name } : {}), file, evidence: [{ file, line: 1 }] });
    if (pkg) g.edge({ from: packageId(pkg.name), to: id, kind: "contains", evidence: [{ file, line: 1 }] });
    lines(readFileSync(join(root, file), "utf8")).forEach((text, i) => {
      const m = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)/i.exec(text);
      if (m) declare(id, { id: `table:${m[1]}`, kind: "db-table", label: m[1]!, ...(pkg ? { package: pkg.name } : {}), file, evidence: [{ file, line: i + 1 }] });
    });
  }

  // --- HTTP calls from clients (fetch / EventSource with a path the routes serve)
  for (const m of parsed.values()) {
    walk(m.sf, (n) => {
      const isFetch = isCallExpression(n) && isIdentifier(n.expression) && n.expression.text === "fetch";
      const isSse = isNewExpression(n) && isIdentifier(n.expression) && n.expression.text === "EventSource";
      if (!isFetch && !isSse) return;
      const arg = (n as { arguments?: readonly Node[] }).arguments?.[0];
      for (const url of urlCandidates(arg)) {
        const bare = url.path.split("?")[0]!;
        const targets = new Set(routes.filter((r) => (url.prefixOnly ? r.path.startsWith(bare) : r.path === bare)).map((r) => r.pkg));
        for (const t of [...targets].sort()) {
          if (!t || t === pkgName(m.file)) continue;
          g.edge({ from: moduleId(m.file), to: packageId(t), kind: "http", detail: [url.path], evidence: [{ file: m.file, line: m.lineOf(n) }] });
        }
      }
    });
  }

  // --- external surfaces
  for (const s of config.surfaces) {
    const id = `surface:${s.id}`;
    const hits: { module: RelPath; ev: Evidence }[] = [];
    for (const m of parsed.values()) {
      for (const site of m.imports) if (s.imports?.includes(site.spec)) hits.push({ module: m.file, ev: { file: m.file, line: site.line } });
      if (s.pattern) {
        const re = new RegExp(s.pattern);
        lines(m.sf.text).forEach((text, i) => {
          if (re.test(text)) hits.push({ module: m.file, ev: { file: m.file, line: i + 1 } });
        });
      }
    }
    if (s.file && parsed.has(s.file.module)) {
      const line = findLine(readFileSync(join(root, s.file.path), "utf8"), new RegExp(s.file.pattern));
      if (line !== undefined) hits.push({ module: s.file.module, ev: { file: s.file.path, line } });
    }
    if (hits.length === 0) continue;
    const sorted = sortEvidence(hits.map((h) => h.ev));
    g.node({ id, kind: "surface", label: s.label, attrs: { direction: s.direction }, evidence: [sorted[0]!] });
    for (const h of hits) {
      const [from, to] = s.direction === "in" ? [id, moduleId(h.module)] : [moduleId(h.module), id];
      g.edge({ from, to, kind: s.direction === "in" ? "invokes" : "uses", evidence: [h.ev] });
    }
  }

  // --- deterministic output
  const nodes = [...g.nodes.values()]
    .map((n) => {
      const out = { id: n.id, kind: n.kind, label: n.label } as FactNode;
      if (n.package) out.package = n.package;
      if (n.file) out.file = n.file;
      if (n.attrs) out.attrs = Object.fromEntries(Object.entries(n.attrs).sort(([a], [b]) => (a < b ? -1 : 1)));
      // externals and surfaces keep only their first sighting; the edges carry the rest
      out.evidence = (n.kind === "external" ? sortEvidence(n.evidence).slice(0, 1) : sortEvidence(n.evidence)).map(formatEvidence);
      return out;
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const edges = [...g.edges.values()]
    .map((e) => {
      const out = { from: e.from, to: e.to, kind: e.kind } as FactEdge;
      if (e.detail) out.detail = [...new Set(e.detail)].sort();
      if (e.typeOnly) out.typeOnly = true;
      if (e.dynamic) out.dynamic = true;
      if (e.section) out.section = e.section;
      out.evidence = sortEvidence(e.evidence).map(formatEvidence);
      return out;
    })
    .sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind));

  const count = <T>(xs: T[], key: (x: T) => string) => {
    const c: Record<string, number> = {};
    for (const x of xs) c[key(x)] = (c[key(x)] ?? 0) + 1;
    return Object.fromEntries(Object.entries(c).sort(([a], [b]) => cmp(a, b)));
  };

  const globs = sourceGlobs(config);
  const files = hashFiles(root, listFiles(root, globs, config.ignore));
  return {
    schema: 1,
    generator: "@slate/arch",
    sources: { globs, ignore: [...config.ignore], commit: lastCommit(root, globs, config.ignore), hash: aggregateHash(files), files },
    counts: { nodes: count(nodes, (n) => n.kind), edges: count(edges, (e) => e.kind) },
    nodes,
    edges,
    unresolved: unresolved.sort((a, b) => cmp(a.file, b.file) || a.line - b.line),
  };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Pretty JSON with one node, edge or unresolved import per line, so regenerations diff line by line. */
export function serializeFacts(graph: FactGraph): string {
  const list = (xs: unknown[]) => (xs.length ? `[\n${xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]` : "[]");
  const head = JSON.stringify({ schema: graph.schema, generator: graph.generator, sources: graph.sources, counts: graph.counts }, null, 2);
  return `${head.slice(0, -2)},\n  "nodes": ${list(graph.nodes)},\n  "edges": ${list(graph.edges)},\n  "unresolved": ${list(graph.unresolved)}\n}\n`;
}
