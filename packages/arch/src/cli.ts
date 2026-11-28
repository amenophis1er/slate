/**
 * `pnpm --filter @slate/arch arch` regenerates docs/architecture from the code;
 * `pnpm --filter @slate/arch arch:check` exits 1 when the generated files are not sound.
 * Options: --root <dir> (default: the repository this package lives in).
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { check } from "./check.js";
import { slateConfig } from "./config.js";
import { generate, writeGenerated } from "./generate.js";

const { values, positionals } = parseArgs({ options: { root: { type: "string" } }, allowPositionals: true });
const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), "../../.."));
const command = positionals[0] ?? "generate";

if (command === "generate") {
  const out = generate(root, slateConfig);
  writeGenerated(root, out);
  const { facts, views } = out;
  const n = Object.entries(facts.counts.nodes).map(([k, v]) => `${v} ${k}`).join(", ");
  console.log(`wrote ${slateConfig.outDir}/facts.json: ${facts.nodes.length} nodes (${n}), ${facts.edges.length} edges`);
  for (const v of Object.values(views)) console.log(`wrote ${slateConfig.outDir}/${v.name}.md: ${v.nodes.length} nodes, ${v.edges.length} edges`);
  for (const u of facts.unresolved) console.warn(`unresolved import ${u.specifier} at ${u.file}:${u.line}`);
  const problems = check(root, slateConfig);
  for (const p of problems) console.error(`${p.file}: ${p.reason}`);
  if (problems.length) process.exit(1);
} else if (command === "check") {
  const problems = check(root, slateConfig);
  for (const p of problems) console.error(`${p.file}: ${p.reason}`);
  if (problems.length) {
    console.error(`architecture docs: ${problems.length} problem${problems.length === 1 ? "" : "s"}; run \`pnpm --filter @slate/arch arch\` to regenerate`);
    process.exit(1);
  }
  console.log("architecture docs are current");
} else {
  console.error(`unknown command: ${command} (expected generate or check)`);
  process.exit(2);
}
