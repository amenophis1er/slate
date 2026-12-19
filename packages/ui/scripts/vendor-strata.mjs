#!/usr/bin/env node
// Builds a vendored copy of Strata (Slate's design system, a private repository) into src/vendor/strata.
// Usage: node scripts/vendor-strata.mjs <path to a Strata checkout>
// Writes a minified ES module, its stylesheet, type declarations and VERSION. The source stays in Strata.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ui = resolve(here, "..");
const out = join(ui, "src/vendor/strata");
const source = process.argv[2] ? resolve(process.argv[2]) : resolve(ui, "../../../strata");
if (!existsSync(join(source, "index.ts"))) {
  console.error(`No Strata checkout at ${source}. Pass its path: node scripts/vendor-strata.mjs <path>`);
  process.exit(1);
}
const git = (...args) => execFileSync("git", ["-C", source, ...args], { encoding: "utf8" }).trim();
const commit = git("rev-parse", "HEAD");
const dirty = git("status", "--porcelain") !== "";

// Work on a copy so the checkout is never written to.
const work = mkdtempSync(join(tmpdir(), "strata-vendor-"));
try {
  for (const dir of ["primitives", "components", "patterns", "templates", "themes", "tokens"]) {
    cpSync(join(source, dir), join(work, dir), { recursive: true });
  }
  for (const file of ["index.ts", "styles.css", "tsconfig.json"]) cpSync(join(source, file), join(work, file));
  symlinkSync(join(source, "node_modules"), join(work, "node_modules"), "dir");
  // Slate loads the fonts itself.
  const css = readFileSync(join(work, "styles.css"), "utf8").replace(/^@import '@fontsource[^;]*;\n/gm, "");
  writeFileSync(join(work, "styles.css"), css);
  writeFileSync(join(work, "entry.ts"), "import './styles.css'\nexport * from './index'\n");
  writeFileSync(
    join(work, "vite.config.mjs"),
    `export default {
  build: {
    outDir: ${JSON.stringify(out)},
    emptyOutDir: true,
    cssCodeSplit: false,
    minify: true,
    lib: { entry: 'entry.ts', formats: ['es'], fileName: () => 'index.js', cssFileName: 'styles' },
    rollupOptions: { external: [/^react($|\\/)/, /^react-dom($|\\/)/, /^lucide-react($|\\/)/, /^react-markdown($|\\/)/] },
  },
}
`,
  );
  const bin = (name) => join(source, "node_modules/.bin", name);
  execFileSync(bin("vite"), ["build", "--logLevel", "warn"], { cwd: work, stdio: "inherit" });
  writeFileSync(
    join(work, "tsconfig.types.json"),
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, outDir: join(out, "types") },
      include: ["index.ts", "primitives", "components", "patterns", "templates", "themes"],
    }),
  );
  execFileSync(bin("tsc"), ["-p", "tsconfig.types.json"], { cwd: work, stdio: "inherit" });
  writeFileSync(join(out, "index.d.ts"), 'export * from "./types/index";\n');
  writeFileSync(
    join(out, "README.md"),
    `# Strata (vendored build)

Slate's design system, built from the private Strata repository by \`packages/ui/scripts/vendor-strata.mjs\`.
This folder holds generated output only: a minified ES module, its stylesheet and type declarations. Do not edit it;
change Strata and vendor it again. VERSION names the Strata commit it was built from.

Copyright (c) 2026 Amen. Strata is not covered by this repository's MIT license; it is included in Slate's
distribution by its author.
`,
  );
  writeFileSync(join(out, "VERSION"), `${commit}${dirty ? " (with uncommitted changes)" : ""}\n`);
  console.log(`Vendored Strata ${commit.slice(0, 7)}${dirty ? " with uncommitted changes" : ""} into ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
