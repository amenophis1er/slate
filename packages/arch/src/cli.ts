/**
 * The arch commands, shared by this package's scripts and `slate arch` in the published CLI:
 *   generate                  regenerate facts.json and the views from the code
 *   check                     exit 1 when the generated files (or components.json) are stale or unsound
 *   verify [file] [--write]   check agent-proposed components (default `<outDir>/components.json`) against facts.json;
 *                             --write drops unsupported edges, corrects evidence, and writes components.json and components.md
 * Options: --root <dir>; for generate, --out <dir> writes the files there in place of `<root>/<outDir>`. The config is `.slate/arch.json` under the root, laid over the one derived from its layout (load.ts).
 * `pnpm --filter @slate/arch arch` and `arch:check` run this on this repository.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { check } from "./check.js";
import { cleanComponents, componentProblems, componentsPaths, parseComponents, renderComponents, serializeComponents, verifyComponents } from "./components.js";
import { type ArchConfig, CONFIG_FILE, commandsOf } from "./config.js";
import type { FactGraph } from "./extract.js";
import { generate, writeGenerated } from "./generate.js";
import { loadConfig } from "./load.js";

export interface Output {
  log: (line: string) => void;
  error: (line: string) => void;
}

export const USAGE = "usage: arch [generate [--out <dir>]|check|verify [file] [--write]] [--root <dir>]";

/** This package's repository, the root of `pnpm --filter @slate/arch arch`. */
const OWN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Runs a command and returns its exit code (2 for a usage error). Without `config`, it is loaded from the root.
 * `defaultRoot` is the root when --root is not given.
 */
export function run(argv: string[], config?: ArchConfig, out: Output = { log: console.log, error: console.error }, defaultRoot = OWN_ROOT): number {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { root: { type: "string" }, write: { type: "boolean" }, out: { type: "string" } }, allowPositionals: true, strict: true });
  } catch (err) {
    out.error(`${(err as Error).message.split("\n")[0]}; ${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const command = positionals[0] ?? "generate";
  const known = ["generate", "check", "verify"];
  if (!known.includes(command)) {
    out.error(`unknown command: ${command} (expected generate, check or verify)`);
    return 2;
  }
  if (positionals.length > (command === "verify" ? 2 : 1) || (values.write && command !== "verify") || (values.out !== undefined && command !== "generate")) {
    out.error(USAGE);
    return 2;
  }
  const root = resolve(values.root ?? defaultRoot);
  if (!existsSync(root)) {
    out.error(`no such directory: ${root}`);
    return 2;
  }
  try {
    const cfg = config ?? loaded(root, out, command === "generate");
    if (command === "generate") return generateCommand(root, cfg, out, values.out === undefined ? undefined : resolve(values.out));
    if (command === "check") return checkCommand(root, cfg, out);
    return verifyCommand(root, cfg, out, positionals[1], values.write === true);
  } catch (err) {
    out.error((err as Error).message);
    return 1;
  }
}

function loaded(root: string, out: Output, say: boolean): ArchConfig {
  const { config, file } = loadConfig(root);
  if (say && !file) out.log(`no ${CONFIG_FILE}; using the config derived from the layout: packages ${config.packages.join(", ")}, modules ${config.modules.join(", ") || "(none)"}`);
  return config;
}

function report(root: string, config: ArchConfig, out: Output) {
  const problems = check(root, config);
  for (const p of problems) out.error(`${p.file}: ${p.reason}`);
  return problems;
}

function generateCommand(root: string, config: ArchConfig, out: Output, into?: string): number {
  const generated = generate(root, config);
  writeGenerated(root, generated, into ? { dir: into, outDir: config.outDir } : undefined);
  const { facts, views, flows } = generated;
  const n = Object.entries(facts.counts.nodes).map(([k, v]) => `${v} ${k}`).join(", ");
  out.log(`wrote ${config.outDir}/facts.json: ${facts.nodes.length} nodes (${n}), ${facts.edges.length} edges`);
  for (const v of Object.values(views)) out.log(`wrote ${config.outDir}/${v.name}.md: ${v.nodes.length} nodes, ${v.edges.length} edges`);
  for (const f of flows) out.log(`wrote ${config.outDir}/${f.spec.name}.md: ${f.spec.participants.length} participants, ${f.spec.steps.length} steps`);
  for (const u of facts.unresolved) out.error(`unresolved import ${u.specifier} at ${u.file}:${u.line}`);
  // Written elsewhere, the repository's own files (if any) are not what was generated: nothing to check.
  if (into) return 0;
  return report(root, config, out).length ? 1 : 0;
}

function checkCommand(root: string, config: ArchConfig, out: Output): number {
  const problems = report(root, config, out);
  if (problems.length) {
    const paths = componentsPaths(config.outDir);
    const onlyComponents = problems.every((p) => p.file === paths.json || p.file === paths.md);
    const fix = onlyComponents ? `fix components.json or run \`${commandsOf(config).verify} --write\`` : `run \`${commandsOf(config).generate}\` to regenerate`;
    out.error(`architecture docs: ${problems.length} problem${problems.length === 1 ? "" : "s"}; ${fix}`);
    return 1;
  }
  out.log("architecture docs are current");
  return 0;
}

function verifyCommand(root: string, config: ArchConfig, out: Output, file: string | undefined, write: boolean): number {
  const paths = componentsPaths(config.outDir);
  const factsPath = `${config.outDir}/facts.json`;
  // the facts must describe the code as it is, or the verdict is about some other code
  const stale = check(root, config).filter((p) => p.file === factsPath);
  if (stale.length) {
    for (const p of stale) out.error(`${p.file}: ${p.reason}`);
    out.error(`verify needs a current facts.json; run \`${commandsOf(config).generate}\` first`);
    return 1;
  }
  const source = file ? resolve(file) : join(root, paths.json);
  const shown = relative(root, source) || source;
  if (!existsSync(source)) {
    out.error(`${shown}: no such file`);
    return 1;
  }
  const facts = JSON.parse(readFileSync(join(root, factsPath), "utf8")) as FactGraph;
  const doc = parseComponents(readFileSync(source, "utf8"), shown);
  const verdict = verifyComponents(doc, facts);
  for (const p of verdict.problems) out.error(`${shown}: ${p}`);
  for (const v of verdict.edges) {
    const name = `${v.edge.from} -> ${v.edge.to}`;
    if (!v.supported) out.error(`${write ? "dropped" : "unsupported"}: ${name}: ${v.problems.join("; ")}`);
    else if (v.problems.length) out.error(`${write ? "evidence corrected" : "evidence"}: ${name}: ${v.problems.join("; ")}${write ? ` (now ${v.evidence.join(", ")})` : ""}`);
  }
  const kept = verdict.edges.filter((v) => v.supported).length;
  const summary = `${doc.components.length} components, ${kept} of ${verdict.edges.length} edges supported by facts.json`;
  if (!write) {
    const n = componentProblems(verdict).length;
    out.log(n ? `${summary}; ${n} problem${n === 1 ? "" : "s"}` : `${summary}; no problems`);
    return n ? 1 : 0;
  }
  if (verdict.problems.length) {
    out.error(`${summary}; fix the components above (edges are dropped for you, components are not); nothing written`);
    return 1;
  }
  const clean = cleanComponents(doc, verdict, facts);
  const cleanVerdict = verifyComponents(clean, facts);
  mkdirSync(join(root, config.outDir), { recursive: true });
  writeFileSync(join(root, paths.json), serializeComponents(clean));
  writeFileSync(join(root, paths.md), renderComponents(clean, cleanVerdict, facts, config.outDir, commandsOf(config)));
  out.log(`wrote ${paths.json} and ${paths.md}: ${summary}`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
