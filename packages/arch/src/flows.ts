/**
 * Flow views: a hand-authored sequence of one request through the system, drawn as a Mermaid
 * sequence diagram and checked against the code. Each step names its evidence (a file and a
 * pattern that must match exactly one line of it); a call between two modules of the same process
 * must follow an import path in facts.json; a step to or from an external surface needs the
 * surface's fact edge; a step may name an entry point (route, MCP tool, event) that one of its ends
 * must declare. Lines are resolved at generation; `check` re-verifies all of it against the code.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { type FactEdge, type FactGraph, moduleId } from "./extract.js";
import type { RelPath } from "./sources.js";
import { type ArchCommands, CONFIG_FILE, DEFAULT_COMMANDS } from "./config.js";
import { META_END, META_START, type ViewSources } from "./views.js";

export interface FlowParticipant {
  /** Mermaid id: a letter, then letters, digits or `_`. */
  id: string;
  label: string;
  /** The process it runs in; consecutive participants of one process are drawn in one box. Required with `modules`. */
  process?: string;
  /** Modules (repository-relative) it stands for; the first is its link. */
  modules?: RelPath[];
  /** Or an external surface of facts.json (the `id` of a surface rule). */
  surface?: string;
}

export interface FlowEvidence {
  file: RelPath;
  /** Regular expression that must match exactly one line of `file`. */
  pattern?: string;
  /** Or the name of a function, class, const, type or method declared in `file`. */
  symbol?: string;
  /**
   * For a line that repeats verbatim: a pattern matching exactly one line of `file`; the evidence
   * is then the first line from there on that matches.
   */
  after?: string;
}

export type StepKind = "call" | "reply" | "callback";

export interface FlowStep {
  from: string;
  to: string;
  label: string;
  /**
   * `call` (default): `from` calls into `to`, so `from` imports `to`. `reply`: the return of an
   * earlier call, so `to` imports `from`. `callback`: `from` invokes a listener `to` registered, so `to` imports `from`.
   */
  kind?: StepKind;
  /** Must sit in a module of `from` or `to`. */
  evidence: FlowEvidence;
  /** A fact node (`route:POST /mcp`, `mcp:move_item`, `event:item.moved`) that a module of `from` or `to` must declare. */
  declares?: string;
}

export interface FlowSpec {
  /** File name without `.md`, e.g. `flow-move-item`. */
  name: string;
  title: string;
  intro: string;
  /** Source globs the flow depends on; a change to a matching file makes it stale. */
  sources: string[];
  participants: FlowParticipant[];
  steps: FlowStep[];
}

export interface ResolvedStep {
  /** `file:line` of the evidence, or null when the pattern matches no line or several. */
  evidence: string | null;
  /** What backs the step, for the table. */
  backing: string;
}

export interface VerifiedFlow {
  steps: ResolvedStep[];
  problems: string[];
}

export interface FlowMeta {
  view: string;
  flow: true;
  sources?: ViewSources;
  /** sha256 of the spec; a changed spec makes the view stale. */
  spec: string;
  steps: { from: string; to: string; evidence: string | null }[];
}

const RESERVED = new Set(["facts", "system", "packages"]);
const ID = /^[A-Za-z][A-Za-z0-9_]*$/;
// Mermaid reads `;` as a statement break and `#` as an entity code in sequence messages.
const UNSAFE = /[;#\n\r]/;

export const flowFile = (outDir: string, flow: FlowSpec) => `${outDir}/${flow.name}.md`;
export const specHash = (flow: FlowSpec) => createHash("sha256").update(JSON.stringify(flow)).digest("hex");
const kindOf = (s: FlowStep): StepKind => s.kind ?? "call";
const short = (file: string) => file.replace(/^packages\//, "").replace("/src/", "/");

export function evidenceRegExp(ev: FlowEvidence): RegExp {
  if (ev.pattern !== undefined) return new RegExp(ev.pattern);
  const s = ev.symbol!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declaration = `\\b(?:function\\*?|class|const|let|var|interface|type|enum)\\s+${s}\\b`;
  const method = `^\\s*(?:(?:public|private|protected|static|async)\\s+)*${s}\\s*(?:<[^>]*>)?\\(`;
  return new RegExp(`(?:${declaration})|(?:${method})`);
}

/** Structural problems with a spec, independent of the code; empty when it is well formed. */
export function validateFlowSpec(flow: FlowSpec): string[] {
  const problems: string[] = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(flow.name)) problems.push(`flow name '${flow.name}' must be lowercase letters, digits and dashes`);
  if (RESERVED.has(flow.name)) problems.push(`flow name '${flow.name}' is taken by a generated file`);
  if (!flow.sources.length) problems.push("a flow needs source globs");
  if (!flow.steps.length) problems.push("a flow needs at least one step");

  const byId = new Map<string, FlowParticipant>();
  const boxes: string[] = [];
  for (const p of flow.participants) {
    if (!ID.test(p.id)) problems.push(`participant id '${p.id}' must be a letter followed by letters, digits or _`);
    if (byId.has(p.id)) problems.push(`participant ${p.id} is declared twice`);
    else byId.set(p.id, p);
    if (UNSAFE.test(p.label)) problems.push(`participant ${p.id}: the label may not contain ; # or a line break`);
    if (!!p.modules?.length === !!p.surface) problems.push(`participant ${p.id} must name either modules or a surface`);
    if (p.modules?.length && !p.process) problems.push(`participant ${p.id} has modules but no process`);
    if (p.process && boxes.at(-1) !== p.process) {
      if (boxes.includes(p.process)) problems.push(`participants of process '${p.process}' must be listed together`);
      boxes.push(p.process);
    }
  }
  const owners = new Map<string, string>();
  for (const p of flow.participants) {
    for (const m of p.modules ?? []) {
      if (owners.has(m)) problems.push(`module ${m} belongs to both ${owners.get(m)} and ${p.id}`);
      else owners.set(m, p.id);
    }
  }

  flow.steps.forEach((s, i) => {
    const at = `step ${i + 1} (${s.from} → ${s.to})`;
    const from = byId.get(s.from);
    const to = byId.get(s.to);
    if (!from) problems.push(`${at}: unknown participant ${s.from}`);
    if (!to) problems.push(`${at}: unknown participant ${s.to}`);
    if (UNSAFE.test(s.label)) problems.push(`${at}: the label may not contain ; # or a line break`);
    if (s.kind !== undefined && !["call", "reply", "callback"].includes(s.kind)) problems.push(`${at}: unknown kind '${s.kind}'`);
    if (from?.surface && to?.surface) problems.push(`${at}: a step needs a module on at least one end`);
    if ((s.evidence.pattern === undefined) === (s.evidence.symbol === undefined)) problems.push(`${at}: evidence needs exactly one of pattern or symbol`);
    for (const [name, p] of [["pattern", s.evidence.pattern], ["anchor", s.evidence.after]] as const) {
      if (p === undefined) continue;
      try {
        new RegExp(p);
      } catch (e) {
        problems.push(`${at}: evidence ${name} is not a regular expression (${(e as Error).message})`);
      }
    }
    if (from && to && ![...(from.modules ?? []), ...(to.modules ?? [])].includes(s.evidence.file)) {
      problems.push(`${at}: evidence ${s.evidence.file} is not a module of ${s.from} or ${s.to}`);
    }
  });
  return problems;
}

/**
 * Import path from any of `starts` (in order of preference) to a module satisfying `goal`, as module
 * files: fewest type-only hops first, then fewest hops, then by path. `typeOnly` says whether any hop is.
 */
function importPath(facts: FactGraph, starts: string[], goal: (id: string) => boolean): { files: string[]; typeOnly: boolean } | null {
  const out = new Map<string, { to: string; typeOnly: boolean }[]>();
  for (const e of facts.edges) {
    if (e.kind !== "imports" || !e.from.startsWith("module:") || !e.to.startsWith("module:")) continue;
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push({ to: e.to, typeOnly: !!e.typeOnly });
  }
  // a small graph: a plain Dijkstra over [type-only hops, hops, start rank], ties broken by module id
  type Cost = [number, number, number];
  const less = (a: Cost, b: Cost) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const best = new Map<string, { cost: Cost; from: string | null; typeOnly: boolean }>();
  starts.map(moduleId).forEach((s, rank) => {
    if (facts.nodes.some((n) => n.id === s) && !best.has(s)) best.set(s, { cost: [0, 0, rank], from: null, typeOnly: false });
  });
  const done = new Set<string>();
  for (;;) {
    let cur: string | undefined;
    for (const [id, b] of best) {
      if (done.has(id)) continue;
      if (cur === undefined || less(b.cost, best.get(cur)!.cost) < 0 || (less(b.cost, best.get(cur)!.cost) === 0 && id < cur)) cur = id;
    }
    if (cur === undefined) return null;
    done.add(cur);
    if (goal(cur)) {
      const files: string[] = [];
      let typeOnly = false;
      for (let at: string | null = cur; at; at = best.get(at)!.from) {
        files.unshift(at.slice("module:".length));
        typeOnly ||= best.get(at)!.typeOnly;
      }
      return { files, typeOnly };
    }
    const c = best.get(cur)!.cost;
    for (const next of out.get(cur) ?? []) {
      const cost: Cost = [c[0] + (next.typeOnly ? 1 : 0), c[1] + 1, c[2]];
      const known = best.get(next.to);
      if (!done.has(next.to) && (!known || less(cost, known.cost) < 0)) best.set(next.to, { cost, from: cur, typeOnly: next.typeOnly });
    }
  }
}

const describePath = (p: { files: string[]; typeOnly: boolean }) =>
  p.files.length === 1 ? `same module ${short(p.files[0]!)}` : `imports ${p.files.map(short).join(" → ")}${p.typeOnly ? " (type-only hop)" : ""}`;

/** Resolves each step's evidence line and backing against the facts and the files under `root`. */
export function verifyFlow(flow: FlowSpec, facts: FactGraph, root: string): VerifiedFlow {
  const structural = validateFlowSpec(flow);
  if (structural.length) return { steps: flow.steps.map(() => ({ evidence: null, backing: "" })), problems: structural };
  const problems: string[] = [];
  const byId = new Map(flow.participants.map((p) => [p.id, p]));
  const nodeIds = new Set(facts.nodes.map((n) => n.id));

  for (const p of flow.participants) {
    for (const m of p.modules ?? []) if (!nodeIds.has(moduleId(m))) problems.push(`participant ${p.id}: ${m} is not a module in facts.json`);
    if (p.surface && !nodeIds.has(`surface:${p.surface}`)) problems.push(`participant ${p.id}: surface ${p.surface} is not in facts.json`);
  }

  const texts = new Map<string, string[] | null>();
  const linesOf = (file: string) => {
    if (!texts.has(file)) texts.set(file, existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8").split(/\r?\n/) : null);
    return texts.get(file)!;
  };

  const steps = flow.steps.map((s, i): ResolvedStep => {
    const at = `step ${i + 1} (${s.from} → ${s.to})`;
    const from = byId.get(s.from)!;
    const to = byId.get(s.to)!;

    // evidence: exactly one matching line
    let evidence: string | null = null;
    const re = evidenceRegExp(s.evidence);
    const what = s.evidence.pattern !== undefined ? `/${s.evidence.pattern}/` : `symbol ${s.evidence.symbol}`;
    const ls = linesOf(s.evidence.file);
    if (!ls) problems.push(`${at}: evidence file ${s.evidence.file} does not exist`);
    else {
      const matching = (r: RegExp, from = 0) => ls.flatMap((l, n) => (n >= from && r.test(l) ? [n + 1] : []));
      const several = (w: string, hits: number[]) => `${at}: ${w} matches ${hits.length} lines of ${s.evidence.file} (${hits.slice(0, 5).join(", ")}); make it match one`;
      if (s.evidence.after !== undefined) {
        const anchors = matching(evidenceRegExp({ file: s.evidence.file, pattern: s.evidence.after }));
        const hit = anchors.length === 1 ? matching(re, anchors[0]! - 1)[0] : undefined;
        if (anchors.length === 0) problems.push(`${at}: evidence anchor /${s.evidence.after}/ matches no line of ${s.evidence.file}`);
        else if (anchors.length > 1) problems.push(several(`evidence anchor /${s.evidence.after}/`, anchors));
        else if (hit === undefined) problems.push(`${at}: evidence ${what} matches no line of ${s.evidence.file} after line ${anchors[0]}`);
        else evidence = `${s.evidence.file}:${hit}`;
      } else {
        const hits = matching(re);
        if (hits.length === 1) evidence = `${s.evidence.file}:${hits[0]}`;
        else if (hits.length === 0) problems.push(`${at}: evidence ${what} matches no line of ${s.evidence.file}`);
        else problems.push(several(`evidence ${what}`, hits));
      }
    }

    // backing
    const backing: string[] = [];
    // the module holding the evidence is where a path should start when it is on that side
    const firstEvidence = (mods: string[]) => [...mods].sort((a, b) => Number(b === s.evidence.file) - Number(a === s.evidence.file));
    if (s.from === s.to) backing.push("within one participant");
    else if (from.surface || to.surface) {
      const surface = `surface:${(from.surface ?? to.surface)!}`;
      const mods = (from.surface ? to : from).modules!;
      const invoked = facts.edges.find((e) => e.kind === "invokes" && e.from === surface && mods.some((m) => e.to === moduleId(m)));
      const usesSurface = (id: string) => facts.edges.some((e) => e.kind === "uses" && e.from === id && e.to === surface);
      const path = invoked ? null : importPath(facts, firstEvidence(mods), usesSurface);
      if (invoked) backing.push(`${surface} drives ${short(invoked.to.slice("module:".length))}`);
      else if (path) backing.push(`${describePath(path)}, which uses ${surface}`);
      else problems.push(`${at}: no fact edge connects ${surface} to ${mods.join(", ")} (directly, or through their imports)`);
    } else if (from.process === to.process) {
      const [importer, importee] = kindOf(s) === "call" ? [from, to] : [to, from];
      const goal = new Set(importee.modules!.map(moduleId));
      const path = importPath(facts, firstEvidence(importer.modules!), (id) => goal.has(id));
      if (path) backing.push(describePath(path));
      else {
        const ends = `from ${importer.modules!.join(", ")} to ${importee.modules!.join(", ")}`;
        problems.push(`${at}: no import path in facts.json ${ends}, so this in-process ${kindOf(s)} is not backed`);
      }
    } else {
      const pkgs = (p: FlowParticipant) => new Set(facts.nodes.filter((n) => p.modules!.some((m) => n.id === moduleId(m))).map((n) => `package:${n.package}`));
      const calls = (a: FlowParticipant, b: FlowParticipant) => (e: FactEdge) => a.modules!.some((m) => e.from === moduleId(m)) && pkgs(b).has(e.to);
      const http = facts.edges.filter((e) => e.kind === "http" && (calls(from, to)(e) || calls(to, from)(e)));
      // the extractor records the static prefix of each URL called; with a route, keep the longest prefix of its path
      const called = [...new Set(http.flatMap((e) => e.detail ?? []).map((d) => d.split("?")[0]!))].sort();
      const route = s.declares?.startsWith("route:") ? s.declares.slice(s.declares.indexOf(" ") + 1) : undefined;
      const prefix = route ? called.filter((d) => route.startsWith(d)).sort((a, b) => b.length - a.length)[0] : undefined;
      const shown = prefix ? [prefix] : called;
      if (shown.length) backing.push(`crosses processes; HTTP call in facts.json: ${shown.join(", ")}`);
      else backing.push(`crosses processes (${from.process} → ${to.process}); evidence only`);
    }

    if (s.declares) {
      const ends = new Set([...(from.modules ?? []), ...(to.modules ?? [])].map(moduleId));
      const decl = facts.edges.find((e) => e.kind === "declares" && e.to === s.declares && ends.has(e.from));
      if (decl) backing.push(`${short(decl.from.slice("module:".length))} declares ${s.declares}`);
      else problems.push(`${at}: ${s.declares} is not declared by a module of ${s.from} or ${s.to} in facts.json`);
    }
    return { evidence, backing: backing.join("; ") };
  });
  return { steps, problems };
}

function relLink(fromDir: string, file: string, line?: number): string {
  return `${posix.relative(fromDir, file)}${line ? `#L${line}` : ""}`;
}

const cell = (s: string) => s.replace(/\|/g, "\\|");

/** The flow as Markdown; `outDir` is where the file goes (repository-relative) so links resolve. */
export function renderFlow(flow: FlowSpec, verified: VerifiedFlow, outDir: string, sources?: ViewSources, commands: ArchCommands = DEFAULT_COMMANDS): string {
  const byId = new Map(flow.participants.map((p) => [p.id, p]));
  const m: string[] = ["sequenceDiagram", "  autonumber"];
  let box: string | undefined;
  for (const p of flow.participants) {
    if (p.process !== box) {
      if (box) m.push("  end");
      if (p.process) m.push(`  box transparent ${p.process}`);
      box = p.process;
    }
    // an outside surface that starts a call is drawn as an actor
    const actor = p.surface && !p.process && flow.steps.some((s) => s.from === p.id && kindOf(s) !== "reply");
    m.push(`${box ? "    " : "  "}${actor ? "actor" : "participant"} ${p.id} as ${p.label}`);
  }
  if (box) m.push("  end");
  for (const s of flow.steps) m.push(`  ${s.from}${kindOf(s) === "reply" ? "-->>" : "->>"}${s.to}: ${s.label}`);

  const stands = (p: FlowParticipant) =>
    p.modules ? p.modules.map((f) => `[${f}](${relLink(outDir, f)})`).join(", ") : `external surface \`${p.surface}\` (facts.json)`;
  const evLink = (ref: string | null, file: string) => {
    if (!ref) return `${file} (no single match)`;
    const line = Number(ref.slice(ref.lastIndexOf(":") + 1));
    return `[${ref}](${relLink(outDir, file, line)})`;
  };
  const meta: FlowMeta = {
    view: flow.name,
    flow: true,
    ...(sources ? { sources } : {}),
    spec: specHash(flow),
    steps: flow.steps.map((s, i) => ({ from: s.from, to: s.to, evidence: verified.steps[i]?.evidence ?? null })),
  };
  return [
    `# ${flow.title}`,
    "",
    `> Generated by \`${commands.generate}\` from the flow spec in \`${CONFIG_FILE}\` and [facts.json](facts.json); do not edit by hand.`,
    `> \`${commands.check}\` says whether it is current: each step's evidence must match one line, and each call inside one process must follow an import path in facts.json.`,
    ...(sources
      ? [
          `> Sources: ${sources.globs.map((g) => `\`${g}\``).join(", ")} (${sources.files} files, content hash \`${sources.hash.slice(0, 12)}\`${sources.commit ? `, last changed in ${sources.commit.slice(0, 7)}` : ""}).`,
        ]
      : []),
    "",
    flow.intro,
    "",
    "```mermaid",
    ...m,
    "```",
    "",
    "## Participants",
    "",
    "| Participant | Process | Stands for |",
    "| --- | --- | --- |",
    ...flow.participants.map((p) => `| ${cell(p.label)} | ${p.process ? cell(p.process) : "outside"} | ${stands(p)} |`),
    "",
    "## Steps",
    "",
    "| # | From | To | Message | Evidence | Backed by |",
    "| --- | --- | --- | --- | --- | --- |",
    ...flow.steps.map((s, i) => {
      const r = verified.steps[i]!;
      const arrow = kindOf(s) === "call" ? "" : ` (${kindOf(s)})`;
      const ends = `${cell(byId.get(s.from)!.label)} | ${cell(byId.get(s.to)!.label)}`;
      return `| ${i + 1} | ${ends} | ${cell(s.label)}${arrow} | ${evLink(r.evidence, s.evidence.file)} | ${cell(r.backing)} |`;
    }),
    "",
    "## How it is checked",
    "",
    "- Each step's evidence is a pattern that must match exactly one line of a module of one of its ends; the line is resolved when the view is generated.",
    "- A call between two modules of the same process must follow an import path in facts.json (a reply or callback, the reverse path); type-only hops count, since services are passed in rather than imported.",
    "- A step to or from an external surface needs the surface's fact edge, from the module or from one it imports.",
    "- A step that names an entry point (route, MCP tool, event) needs a module of one of its ends to declare it.",
    "- Steps between processes are backed by their evidence (and the HTTP call in facts.json, where the extractor finds one).",
    "",
    META_START,
    JSON.stringify(meta, null, 2),
    META_END,
    "",
  ].join("\n");
}
