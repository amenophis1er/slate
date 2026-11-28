import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArchConfig } from "./config.js";
import { type FactGraph, sourceGlobs } from "./extract.js";
import { VIEW_FILES, type ViewName } from "./generate.js";
import { aggregateHash, describeDiff, diffSources, hashFiles, listFiles, matchesAny } from "./sources.js";
import { readMeta, validateView } from "./validate.js";

export interface Problem {
  /** Repository-relative path of the generated file the problem is about. */
  file: string;
  reason: string;
}

const REGENERATE = "run `pnpm --filter @slate/arch arch`";
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const at = (commit: string | null | undefined) => (commit ? ` (generated when the sources were at ${commit.slice(0, 7)})` : "");

/**
 * Everything wrong with the generated architecture docs; empty when they are sound and current.
 * Staleness is decided by content hashes of the source files, so it holds for uncommitted edits too.
 */
export function check(root: string, config: ArchConfig): Problem[] {
  const factsPath = `${config.outDir}/facts.json`;
  if (!existsSync(join(root, factsPath))) return [{ file: factsPath, reason: `missing; ${REGENERATE}` }];
  const facts = JSON.parse(readFileSync(join(root, factsPath), "utf8")) as FactGraph;
  const problems: Problem[] = [];

  // facts.json: same globs as the config, and no source changed since it was written
  const recorded = facts.sources;
  if (!sameList(recorded.globs, sourceGlobs(config)) || !sameList(recorded.ignore, config.ignore)) {
    problems.push({ file: factsPath, reason: `stale: the extractor's source globs changed since generation; ${REGENERATE}` });
  }
  const current = hashFiles(root, listFiles(root, recorded.globs, recorded.ignore));
  if (aggregateHash(current) !== recorded.hash) {
    problems.push({ file: factsPath, reason: `stale: sources changed since generation${at(recorded.commit)}: ${describeDiff(diffSources(recorded.files, current))}` });
  }

  for (const name of Object.keys(VIEW_FILES) as ViewName[]) {
    const file = `${config.outDir}/${VIEW_FILES[name]}`;
    if (!existsSync(join(root, file))) {
      problems.push({ file, reason: `missing; ${REGENERATE}` });
      continue;
    }
    const md = readFileSync(join(root, file), "utf8");
    const src = readMeta(md)?.sources;
    if (!src) {
      problems.push({ file, reason: `stale: it does not record the sources it was generated from; ${REGENERATE}` });
    } else {
      if (!sameList(src.globs, config.views[name].sources)) problems.push({ file, reason: `stale: the view's source globs changed since generation; ${REGENERATE}` });
      const now = hashFiles(root, listFiles(root, src.globs, src.ignore));
      // the per-file hashes in facts.json are the baseline when the view was drawn from those facts
      const baseline = Object.fromEntries(Object.entries(recorded.files).filter(([f]) => matchesAny(f, src.globs) && !matchesAny(f, src.ignore)));
      const fromTheseFacts = aggregateHash(baseline) === src.hash;
      if (aggregateHash(now) !== src.hash) {
        const why = fromTheseFacts ? describeDiff(diffSources(baseline, now)) : "it was drawn from an older or newer facts.json than the one committed";
        problems.push({ file, reason: `stale: sources changed since generation${at(src.commit)}: ${why}` });
      } else if (!fromTheseFacts) {
        problems.push({ file, reason: "stale: facts.json was regenerated without this view" });
      }
    }
    for (const reason of validateView(md, file, facts, root)) problems.push({ file, reason });
  }
  return problems;
}
