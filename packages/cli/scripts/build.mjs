// Bundles cli + server + mcp + core into dist/ (node: builtins stay external, so
// node:sqlite comes from the runtime), copies core's SQL migrations to
// ./migrations (where core looks, relative to the bundle) and the built UI to
// dist/ui (where the server looks first). The published package's only dependencies are
// TypeScript and the native SVG renderer that draws design frames for agents.
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs";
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

// A page of another version than its server asks to be reloaded, which would not help here.
const { version } = JSON.parse(readFileSync(at("package.json"), "utf8"));
const carries = (f) => f.endsWith(".js") && [`"${version}"`, `'${version}'`, `\`${version}\``].some((v) => readFileSync(`${ui}/assets/${f}`, "utf8").includes(v));
if (!readdirSync(`${ui}/assets`).some(carries)) {
  console.error(`slate build: the UI in ${ui} was built for another version than ${version}; build it again (pnpm -r build)`);
  process.exit(1);
}

rmSync(at("dist"), { recursive: true, force: true });
rmSync(at("migrations"), { recursive: true, force: true });

const { metafile } = await build({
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
  metafile: true,
});

// What `slate mcp` loads, one process per agent session: bin.ts, what it awaits on the way, and the proxy, each with all
// it imports. With node:sqlite in there every session starts slower, and older Node versions print a warning.
const seen = new Set();
const load = (file, via) => {
  if (seen.has(file)) return;
  seen.add(file);
  for (const i of metafile.outputs[file].imports) {
    if (i.kind === "dynamic-import") continue;
    if (/^(node:)?sqlite$/.test(i.path)) {
      console.error(`slate build: \`slate mcp\` would load ${i.path}: ${[...via, file].join(" > ")}. Something it imports pulls in @slate/core; see packages/core/src/client-name.ts`);
      process.exit(1);
    }
    if (!i.external) load(i.path, [...via, file]);
  }
};
for (const entry of ["bin", "local", "service", "commands"]) {
  const output = Object.keys(metafile.outputs).find((o) => metafile.outputs[o].entryPoint?.endsWith(`src/${entry}.ts`));
  if (!output) throw new Error(`slate build: no chunk for src/${entry}.ts, which \`slate mcp\` loads; correct the list here`);
  load(output, []);
}

cpSync(at("../core/migrations"), at("migrations"), { recursive: true });
cpSync(ui, at("dist/ui"), { recursive: true });
chmodSync(at("dist/bin.js"), 0o755);
