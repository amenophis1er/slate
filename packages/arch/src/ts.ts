/**
 * The TypeScript 7 compiler API, loaded at run time rather than imported. It is a JavaScript wrapper around a native binary
 * (a per-platform npm package), so it cannot be bundled into the `slate` CLI: `slateboard` depends on it instead, on one exact
 * version, as the API is not a stable one (7.1 moved and changed it). So slate's own is used (its dependency, or this
 * monorepo's), and the repository's only when that is missing.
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
  let ast: typeof Ast;
  let sync: typeof Sync;
  try {
    ast = require("typescript/unstable/ast") as typeof Ast;
    sync = require("typescript/unstable/sync") as typeof Sync;
  } catch {
    return `version ${version}, which has another compiler API`;
  }
  const ts = { ...ast, API: sync.API, version, from: manifest };
  cache.set(manifest, ts);
  return ts;
}

/** TypeScript 7 as this module resolves it, else as the repository at `root` does; throws `TypeScriptMissing` when neither has it. */
export function loadTypeScript(root: string, own: NodeJS.Require = createRequire(import.meta.url)): TypeScript {
  const tried: string[] = [];
  for (const [where, require] of [
    ["slate's install", own],
    [root, createRequire(join(root, "package.json"))],
  ] as const) {
    const got = loadFrom(require);
    if (typeof got !== "string") return got;
    tried.push(`${where}: ${got}`);
  }
  throw new TypeScriptMissing(
    `the architecture extractor needs TypeScript 7.0 (${tried.join("; ")}); slateboard installs it with itself, so reinstall ` +
      "slate (npm i -g slateboard), or install it in the repository (npm i -D typescript@7.0)",
  );
}
