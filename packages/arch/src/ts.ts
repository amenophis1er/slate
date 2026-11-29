/**
 * The TypeScript 7 compiler API, loaded at run time rather than imported. It is a JavaScript wrapper around a native binary
 * (a per-platform npm package), so it cannot be bundled into the `slate` CLI; the CLI uses the repository's own `typescript`
 * when it is version 7 or later, and otherwise one installed next to slate (a global `npm i -g typescript`, or this monorepo's).
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type * as Ast from "typescript/unstable/ast";
import type * as Sync from "typescript/unstable/sync";

export type TypeScript = typeof Ast & { API: typeof Sync.API; version: string; from: string };

export class TypeScriptMissing extends Error {}

const cache = new Map<string, TypeScript>();

/** `require` of an ES module (Node 22.12+), so the extractor stays synchronous. */
function loadFrom(require: NodeJS.Require): TypeScript | string {
  let manifest: string;
  try {
    manifest = require.resolve("typescript/package.json");
  } catch {
    return "not installed";
  }
  const version = (require(manifest) as { version: string }).version;
  if (Number(version.split(".")[0]) < 7) return `version ${version}`;
  const cached = cache.get(manifest);
  if (cached) return cached;
  const ast = require("typescript/unstable/ast") as typeof Ast;
  const sync = require("typescript/unstable/sync") as typeof Sync;
  const ts = { ...ast, API: sync.API, version, from: manifest };
  cache.set(manifest, ts);
  return ts;
}

/** TypeScript 7+ as the repository at `root` resolves it, else as this module does; throws `TypeScriptMissing` when neither has it. */
export function loadTypeScript(root: string): TypeScript {
  const tried: string[] = [];
  for (const [where, require] of [
    [root, createRequire(join(root, "package.json"))],
    ["slate's install", createRequire(import.meta.url)],
  ] as const) {
    const got = loadFrom(require);
    if (typeof got !== "string") return got;
    tried.push(`${where}: ${got}`);
  }
  throw new TypeScriptMissing(
    `the architecture extractor needs TypeScript 7 or later (${tried.join("; ")}); install it in the repository (npm i -D typescript@7), ` +
      "or next to slate (npm i -g typescript@7 for a global slate, npx -p slateboard -p typescript@7 slate … with npx)",
  );
}
