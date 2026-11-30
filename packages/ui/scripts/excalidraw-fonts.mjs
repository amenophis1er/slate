// Copies Excalidraw's fonts into public/excalidraw/fonts, so the canvas loads them from slate and nothing from a CDN.
// Xiaolai (handwritten Chinese, 12 MB of the 13) is left out: text in it falls back to the system's font.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set(["Xiaolai"]);
const here = path.dirname(fileURLToPath(import.meta.url));
// The package exports neither its package.json nor its fonts, so it is found where pnpm links it for this package.
const from = path.join(here, "..", "node_modules", "@excalidraw", "excalidraw", "dist", "prod", "fonts");
const to = path.join(here, "..", "public", "excalidraw", "fonts");

if (!existsSync(from)) throw new Error(`Excalidraw's fonts are not at ${from}; has its package layout changed?`);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const family of readdirSync(from)) {
  if (!SKIP.has(family)) cpSync(path.join(from, family), path.join(to, family), { recursive: true });
}
