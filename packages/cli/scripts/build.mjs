// Bundles cli + server + mcp + core into dist/ (node: builtins stay external, so
// node:sqlite comes from the runtime), copies core's SQL migrations to
// ./migrations (where core looks, relative to the bundle) and the built UI to
// dist/ui (where the server looks first). The published package has no dependencies.
import { chmodSync, cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const ui = at("../ui/dist");
if (!existsSync(`${ui}/index.html`)) {
  console.error(`roadboard build: ${ui}/index.html is missing; build @roadboard/ui first (pnpm -r build)`);
  process.exit(1);
}

rmSync(at("dist"), { recursive: true, force: true });
rmSync(at("migrations"), { recursive: true, force: true });

await build({
  entryPoints: [at("src/bin.ts")],
  outdir: at("dist"),
  bundle: true,
  splitting: true, // `roadboard mcp` loads only the proxy, not the server and database code
  format: "esm",
  platform: "node",
  target: "node22",
  conditions: ["@roadboard/source"],
  external: ["node:*"],
  // A few CommonJS dependencies call require(); give every ESM chunk one.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  logLevel: "warning",
});

cpSync(at("../core/migrations"), at("migrations"), { recursive: true });
cpSync(ui, at("dist/ui"), { recursive: true });
cpSync(at("../../README.md"), at("README.md"));
chmodSync(at("dist/bin.js"), 0o755);
