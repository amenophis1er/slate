// Bundles cli + server + mcp + core into dist/ (node: builtins stay external, so
// node:sqlite comes from the runtime), copies core's SQL migrations to
// ./migrations (where core looks, relative to the bundle) and the built UI to
// dist/ui (where the server looks first). The published package's only dependencies are
// TypeScript and the native SVG renderer that draws design frames for agents.
import { chmodSync, cpSync, existsSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

// A pack that failed after prepack (scripts/pack.mjs) left the stripped manifest in place.
if (existsSync(at("package.json.orig"))) {
  renameSync(at("package.json.orig"), at("package.json"));
  console.error("slate build: restored package.json from an interrupted npm pack");
}

const ui = at("../ui/dist");
if (!existsSync(`${ui}/index.html`)) {
  console.error(`slate build: ${ui}/index.html is missing; build @slate/ui first (pnpm -r build)`);
  process.exit(1);
}

rmSync(at("dist"), { recursive: true, force: true });
rmSync(at("migrations"), { recursive: true, force: true });

await build({
  entryPoints: [at("src/bin.ts")],
  outdir: at("dist"),
  bundle: true,
  splitting: true, // `slate mcp` loads only the proxy, not the server and database code
  format: "esm",
  platform: "node",
  target: "node22",
  conditions: ["@slate/source"],
  // The SVG renderer is native: installed as a dependency, with the build for the user's platform.
  external: ["node:*", "@resvg/resvg-js"],
  // A few CommonJS dependencies call require(); give every ESM chunk one.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  logLevel: "warning",
});

cpSync(at("../core/migrations"), at("migrations"), { recursive: true });
cpSync(ui, at("dist/ui"), { recursive: true });
chmodSync(at("dist/bin.js"), 0o755);
