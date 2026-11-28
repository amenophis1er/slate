import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArchConfig } from "./config.js";
import type { FactGraph } from "./extract.js";
import { VIEW_FILES, type ViewName } from "./generate.js";
import { validateView } from "./validate.js";

export interface Problem {
  /** Repository-relative path of the generated file the problem is about. */
  file: string;
  reason: string;
}

/** Everything wrong with the generated architecture docs; empty when they are sound. */
export function check(root: string, config: ArchConfig): Problem[] {
  const factsPath = `${config.outDir}/facts.json`;
  if (!existsSync(join(root, factsPath))) return [{ file: factsPath, reason: "missing; run `pnpm --filter @slate/arch arch`" }];
  const facts = JSON.parse(readFileSync(join(root, factsPath), "utf8")) as FactGraph;
  const problems: Problem[] = [];
  for (const name of Object.keys(VIEW_FILES) as ViewName[]) {
    const file = `${config.outDir}/${VIEW_FILES[name]}`;
    if (!existsSync(join(root, file))) {
      problems.push({ file, reason: "missing; run `pnpm --filter @slate/arch arch`" });
      continue;
    }
    for (const reason of validateView(readFileSync(join(root, file), "utf8"), file, facts, root)) problems.push({ file, reason });
  }
  return problems;
}
