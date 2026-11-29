/**
 * `pnpm --filter @slate/arch arch` regenerates docs/architecture from the code;
 * `pnpm --filter @slate/arch arch:check` exits 1 when the generated files are stale or unsound.
 * Options: --root <dir> (default: the repository this package lives in).
 */
import { realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { check } from "./check.js";
import { type ArchConfig, slateConfig } from "./config.js";
import { generate, writeGenerated } from "./generate.js";

export interface Output {
  log: (line: string) => void;
  error: (line: string) => void;
}

/** Runs a command and returns its exit code. */
export function run(argv: string[], config: ArchConfig, out: Output = { log: console.log, error: console.error }): number {
  const { values, positionals } = parseArgs({ args: argv, options: { root: { type: "string" } }, allowPositionals: true });
  const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), "../../.."));
  const command = positionals[0] ?? "generate";
  const report = () => {
    const problems = check(root, config);
    for (const p of problems) out.error(`${p.file}: ${p.reason}`);
    return problems;
  };

  if (command === "generate") {
    const generated = generate(root, config);
    writeGenerated(root, generated);
    const { facts, views, flows } = generated;
    const n = Object.entries(facts.counts.nodes).map(([k, v]) => `${v} ${k}`).join(", ");
    out.log(`wrote ${config.outDir}/facts.json: ${facts.nodes.length} nodes (${n}), ${facts.edges.length} edges`);
    for (const v of Object.values(views)) out.log(`wrote ${config.outDir}/${v.name}.md: ${v.nodes.length} nodes, ${v.edges.length} edges`);
    for (const f of flows) out.log(`wrote ${config.outDir}/${f.spec.name}.md: ${f.spec.participants.length} participants, ${f.spec.steps.length} steps`);
    for (const u of facts.unresolved) out.error(`unresolved import ${u.specifier} at ${u.file}:${u.line}`);
    return report().length ? 1 : 0;
  }
  if (command === "check") {
    const problems = report();
    if (problems.length) {
      out.error(`architecture docs: ${problems.length} problem${problems.length === 1 ? "" : "s"}; run \`pnpm --filter @slate/arch arch\` to regenerate`);
      return 1;
    }
    out.log("architecture docs are current");
    return 0;
  }
  out.error(`unknown command: ${command} (expected generate or check)`);
  return 2;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2), slateConfig);
}
