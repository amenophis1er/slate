import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { type ArchConfig, commandsOf } from "./config.js";
import { type FactGraph, extractFacts, serializeFacts } from "./extract.js";
import { type FlowSpec, type VerifiedFlow, flowFile, renderFlow, verifyFlow } from "./flows.js";
import { aggregateHash, lastCommit, matchesAny } from "./sources.js";
import { type View, type ViewSources, packagesView, renderView, systemView } from "./views.js";

export const VIEW_FILES = { system: "system.md", packages: "packages.md" } as const;
export type ViewName = keyof typeof VIEW_FILES;

export function buildViews(facts: FactGraph, config: ArchConfig): Record<ViewName, View> {
  return {
    system: systemView(facts, config.views.system.maxNodes, config.views.system.intro),
    packages: packagesView(facts, config.views.packages.maxNodes, config.views.packages.intro),
  };
}

/**
 * The slice of the fact graph's sources a view depends on. The hash is computed from the per-file
 * hashes recorded in facts.json, so a view and the facts it was drawn from always agree.
 */
export function viewSources(root: string, facts: FactGraph, config: ArchConfig, name: ViewName): ViewSources {
  return sourcesFor(root, facts, config.views[name].sources);
}

/** The same for any globs (a flow's). */
export function sourcesFor(root: string, facts: FactGraph, globs: string[]): ViewSources {
  const files = Object.fromEntries(Object.entries(facts.sources.files).filter(([f]) => matchesAny(f, globs)));
  return {
    globs: [...globs],
    ignore: [...facts.sources.ignore],
    commit: lastCommit(root, globs, facts.sources.ignore),
    hash: aggregateHash(files),
    files: Object.keys(files).length,
  };
}

export interface Generated {
  facts: FactGraph;
  views: Record<ViewName, View>;
  flows: { spec: FlowSpec; verified: VerifiedFlow }[];
  files: Record<string, string>;
}

/** Extract the facts and render every view; writes nothing. Keys of `files` are repository-relative. */
export function generate(root: string, config: ArchConfig): Generated {
  const facts = extractFacts(root, config);
  const views = buildViews(facts, config);
  const files: Record<string, string> = { [`${config.outDir}/facts.json`]: serializeFacts(facts) };
  for (const name of Object.keys(VIEW_FILES) as ViewName[]) {
    files[`${config.outDir}/${VIEW_FILES[name]}`] = renderView(views[name], config.outDir, viewSources(root, facts, config, name), commandsOf(config));
  }
  // a flow whose spec no longer holds is still written (unmatched evidence shown as such); `check` says why
  const flows = (config.flows ?? []).map((spec) => ({ spec, verified: verifyFlow(spec, facts, root) }));
  for (const { spec, verified } of flows) files[flowFile(config.outDir, spec)] = renderFlow(spec, verified, config.outDir, sourcesFor(root, facts, spec.sources), commandsOf(config));
  return { facts, views, flows, files };
}

/** Writes the files whose content changed (an unchanged file keeps its mtime, and a watcher of the directory hears nothing). */
/**
 * A generated file without its "last changed in <sha>" stamps. The stamp names the last commit touching the sources, and
 * committing the regenerated files makes a new one; without this, every commit would leave them to rewrite for the stamp alone.
 */
export const unstamped = (text: string) => text.replace(/last changed in [0-9a-f]{7,40}/g, "last changed in _").replace(/"commit":(\s*)"[0-9a-f]{40}"/g, '"commit":$1"_"');

/**
 * `into`, when given, is a directory the files go to in place of the root's `outDir` (slate's cached copy of a
 * repository's views): `<outDir>/system.md` is written to `<into>/system.md`. The content is the same either way.
 */
export function writeGenerated(root: string, generated: Generated, into?: { dir: string; outDir: string }): void {
  for (const [path, text] of Object.entries(generated.files)) {
    const abs = into ? join(into.dir, relative(into.outDir, path)) : join(root, path);
    // Unchanged but for the stamp: keep the file as it is (its content hash still matches, so `check` agrees).
    if (existsSync(abs) && unstamped(readFileSync(abs, "utf8")) === unstamped(text)) continue;
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, text);
  }
}
