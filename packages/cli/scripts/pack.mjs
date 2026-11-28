// npm lifecycle hooks for `npm pack` / `npm publish` (run with "prepack" or "postpack").
//
// prepack: inside the monorepo, rebuild dist/ so the tarball is never stale; outside
// it (no ../core or ../ui next to this package) skip the build and just require an
// existing dist/. Then strip the manifest down to what users need: devDependencies
// point at private `workspace:*` packages that are bundled into dist/, and the
// scripts only make sense in the monorepo. The full manifest is kept in
// package.json.orig and put back by postpack. npm skips postpack when the pack
// fails (say, a missing --pack-destination), so the next prepack and
// scripts/build.mjs (pnpm -r build) also put it back.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const manifest = at("package.json");
const saved = at("package.json.orig");

function restore() {
  if (existsSync(saved)) renameSync(saved, manifest);
}

const phase = process.argv[2];
if (phase === "postpack") {
  restore();
} else if (phase === "prepack") {
  restore();
  const inMonorepo = existsSync(at("../core/package.json")) && existsSync(at("../ui/package.json"));
  if (inMonorepo) {
    execFileSync(process.execPath, [at("scripts/build.mjs")], { stdio: "inherit" });
  } else if (!existsSync(at("dist/bin.js"))) {
    console.error("slate pack: dist/bin.js is missing and the monorepo is not here to build it");
    process.exit(1);
  }
  const text = readFileSync(manifest, "utf8");
  const pkg = JSON.parse(text);
  delete pkg.devDependencies;
  delete pkg.scripts;
  writeFileSync(saved, text);
  writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`);
} else {
  console.error("usage: node scripts/pack.mjs prepack|postpack");
  process.exit(2);
}
