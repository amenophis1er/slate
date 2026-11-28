/**
 * `pnpm --filter @slate/arch arch` regenerates docs/architecture from the code.
 * Options: --root <dir> (default: the repository this package lives in).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { slateConfig } from "./config.js";
import { extractFacts, serializeFacts } from "./extract.js";

const { values, positionals } = parseArgs({ options: { root: { type: "string" } }, allowPositionals: true });
const root = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), "../../.."));
const command = positionals[0] ?? "generate";

if (command === "generate") {
  const facts = extractFacts(root, slateConfig);
  const out = join(root, slateConfig.outDir, "facts.json");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, serializeFacts(facts));
  const n = Object.entries(facts.counts.nodes).map(([k, v]) => `${v} ${k}`).join(", ");
  console.log(`wrote ${slateConfig.outDir}/facts.json: ${facts.nodes.length} nodes (${n}), ${facts.edges.length} edges`);
  for (const u of facts.unresolved) console.warn(`unresolved import ${u.specifier} at ${u.file}:${u.line}`);
} else {
  console.error(`unknown command: ${command} (expected generate)`);
  process.exit(2);
}
