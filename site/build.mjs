// Builds the landing page into site/dist: fills the template with the version, the commands and the MCP tool list
// (read from catalog(), the same registrations the server makes, so the page can't drift from what agents get), and
// copies the fonts and the icons beside it. Its tokens are the app's own, so the page always wears the app's colours. Fails if a placeholder is left unfilled.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalog } from "@slate/mcp";
import { HORIZON, strataSvg } from "./strata.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const out = join(here, "dist");
const require = createRequire(import.meta.url);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The commands on the page, copied from where they are defined: the package name, the plugin's marketplace.
const cli = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8"));
const market = JSON.parse(readFileSync(join(root, ".claude-plugin/marketplace.json"), "utf8"));
const plugin = market.plugins[0].name;
const repo = "amenophis1er/slate";
const commands = {
  INSTALL: `npm i -g ${cli.name}`,
  SERVICE: "slate service install",
  CLAUDE: "claude mcp add --scope user slate -- slate mcp",
  CODEX: "codex mcp add slate -- slate mcp",
  MARKET: `/plugin marketplace add ${repo}`,
  PLUGIN: `/plugin install ${plugin}@${market.name}`,
};

// Tools, grouped by what they act on. A tool the groups don't name lands in "Board and items", so a new tool shows up
// without anyone editing this file.
const groups = [
  ["Agents at work", /^(get_next|claim_item|release_item|get_focus)$/],
  ["Artifacts", /artifact/],
  ["References and links", /ref|link/],
  ["Workspaces and projects", /workspace|project|overview|resolve_context|set_statuses/],
  ["Board and items", /.*/],
];
const { tools, prompts } = catalog();
const byGroup = new Map(groups.map(([name]) => [name, []]));
for (const t of tools) byGroup.get(groups.find(([, re]) => re.test(t.name))[0]).push(t);
const first = (d) => {
  const s = d.split(/(?<=\.)\s/)[0];
  return s.length > 220 ? `${s.slice(0, 217)}…` : s;
};
const toolHtml = [...byGroup]
  .filter(([, list]) => list.length)
  .map(
    ([name, list]) => `<div class="tool-group reveal">
          <h3 class="label">${esc(name)} <span class="count">${list.length}</span></h3>
          <ul>${list
            .map(
              (t) =>
                `<li><button type="button" class="tool${t.destructive ? " destructive" : ""}" data-desc="${esc(first(t.description))}" data-kind="${t.destructive ? "Deletes for good, asks to confirm" : t.readOnly ? "Reads only" : "Changes the board"}">${esc(t.name)}</button></li>`,
            )
            .join("")}</ul>
        </div>`,
  )
  .join("\n        ");

// The app's tokens name Strata's roles (--st-*), whose values are in the vendored stylesheet. The page needs only the
// values, not Strata's component styles, so take the roles the tokens reach, in light and dark.
const strata = readFileSync(join(root, "packages/ui/src/vendor/strata/styles.css"), "utf8");
const appTokens = readFileSync(join(root, "packages/ui/src/styles/tokens.css"), "utf8");
const roles = (selector) => {
  const found = new Map();
  for (let at = strata.indexOf(`${selector}{`); at >= 0; at = strata.indexOf(`${selector}{`, at + 1)) {
    const body = strata.slice(at + selector.length + 1, strata.indexOf("}", at));
    for (const m of body.matchAll(/(--st-[\w-]+):([^;]+)/g)) found.set(m[1], m[2].trim());
  }
  if (!found.size) throw new Error(`site: no ${selector} block in Strata's stylesheet`);
  return found;
};
const light = roles(":where(.strata,[data-strata])");
const dark = roles("[data-strata=dark]");
const used = new Set();
const reach = (css) => {
  for (const [, name] of css.matchAll(/var\((--st-[\w-]+)/g)) {
    if (used.has(name)) continue;
    if (!light.has(name)) throw new Error(`site: Strata has no ${name}`);
    used.add(name);
    reach(light.get(name));
    if (dark.has(name)) reach(dark.get(name));
  }
};
reach(appTokens);
const block = (map, indent = "  ") => [...map].filter(([k]) => used.has(k)).map(([k, v]) => `${indent}${k}: ${v};`).join("\n");
const tokensCss = `/* Built by site/build.mjs from the app's tokens and Strata's roles. */
:root {
  color-scheme: light;
${block(light)}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
${block(dark, "    ")}
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
${block(dark)}
}
${appTokens}`;
// A role's final value, for what can't read a variable (the browser's theme colour).
const resolve = (name, map) => {
  const v = map.get(name) ?? light.get(name);
  const ref = /^var\((--st-[\w-]+)\)$/.exec(v);
  return ref ? resolve(ref[1], map) : v;
};

const values = {
  STRATA: strataSvg(),
  HORIZON: String(HORIZON),
  PAPER_LIGHT: resolve("--st-paper", light),
  PAPER_DARK: resolve("--st-paper", dark),
  ...Object.fromEntries(Object.entries(commands).map(([k, v]) => [k, esc(v)])),
  VERSION: esc(cli.version),
  NPM: esc(cli.name),
  REPO: repo,
  TOOL_COUNT: String(tools.length),
  PROMPT_COUNT: String(prompts.length),
  TOOLS: toolHtml,
  FIRST_TOOL: esc(first(tools.find((t) => t.name === "get_next")?.description ?? tools[0].description)),
  YEAR: String(new Date().getFullYear()),
};

const html = readFileSync(join(here, "src/index.html"), "utf8").replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => values[k] ?? m);
const left = html.match(/\{\{[A-Z_]+\}\}/);
if (left) throw new Error(`site: ${left[0]} has no value`);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "fonts"), { recursive: true });
writeFileSync(join(out, "index.html"), html);
cpSync(join(here, "src/site.css"), join(out, "site.css"));
cpSync(join(here, "src/layers.css"), join(out, "layers.css"));
const milestones = JSON.stringify(JSON.parse(readFileSync(join(here, "src/milestones.json"), "utf8")));
writeFileSync(join(out, "live.js"), readFileSync(join(here, "src/live.js"), "utf8").replace("__MILESTONES__", () => milestones));
cpSync(join(here, "src/live.css"), join(out, "live.css"));
// The hand the drawing screen is lettered in, as the app's canvas has it. Its largest file holds the Latin letters.
const hand = join(root, "packages/ui/node_modules/@excalidraw/excalidraw/dist/prod/fonts/Excalifont");
const letters = readdirSync(hand).map((f) => readFileSync(join(hand, f))).sort((a, b) => b.length - a.length)[0];
writeFileSync(join(out, "excalifont.woff2"), letters);
cpSync(join(here, "src/shots"), join(out, "shots"), { recursive: true });
cpSync(join(here, "src/site.js"), join(out, "site.js"));
writeFileSync(join(out, "tokens.css"), tokensCss);
for (const f of ["favicon.svg", "favicon.ico", "apple-touch-icon.png", "icon-512.png"]) cpSync(join(root, "packages/ui/public", f), join(out, f));
for (const [pkg, file] of [
  ["@fontsource-variable/atkinson-hyperlegible-next", "atkinson-hyperlegible-next-latin-wght-normal.woff2"],
  ["@fontsource-variable/atkinson-hyperlegible-mono", "atkinson-hyperlegible-mono-latin-wght-normal.woff2"],
]) {
  cpSync(join(dirname(require.resolve(`${pkg}/package.json`)), "files", file), join(out, "fonts", file));
}
console.log(`site: dist/index.html, ${tools.length} tools, ${cli.name}@${cli.version}`);
