import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArchConfig } from "./config.js";
import { type FactGraph, extractFacts, serializeFacts } from "./extract.js";
import { type View, packagesView, renderView, systemView } from "./views.js";

export const VIEW_FILES = { system: "system.md", packages: "packages.md" } as const;
export type ViewName = keyof typeof VIEW_FILES;

export function buildViews(facts: FactGraph, config: ArchConfig): Record<ViewName, View> {
  return {
    system: systemView(facts, config.views.system.maxNodes),
    packages: packagesView(facts, config.views.packages.maxNodes),
  };
}

export interface Generated {
  facts: FactGraph;
  views: Record<ViewName, View>;
  files: Record<string, string>;
}

/** Extract the facts and render every view; writes nothing. Keys of `files` are repository-relative. */
export function generate(root: string, config: ArchConfig): Generated {
  const facts = extractFacts(root, config);
  const views = buildViews(facts, config);
  const files: Record<string, string> = { [`${config.outDir}/facts.json`]: serializeFacts(facts) };
  for (const name of Object.keys(VIEW_FILES) as ViewName[]) {
    files[`${config.outDir}/${VIEW_FILES[name]}`] = renderView(views[name], config.outDir);
  }
  return { facts, views, files };
}

export function writeGenerated(root: string, generated: Generated): void {
  for (const [path, text] of Object.entries(generated.files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
