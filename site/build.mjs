// Builds the landing page into site/dist: fills the template with the version, the commands and the rock it descends
// through, and copies the screens, the fonts and the icons beside it. Its tokens are the app's own, so the page always
// wears the app's colours. Fails if a placeholder is left unfilled.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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
  CONNECT: "slate connect",
  CLAUDE: "claude mcp add --scope user slate -- slate mcp",
  CODEX: "codex mcp add slate -- slate mcp",
  MARKET: `/plugin marketplace add ${repo}`,
  PLUGIN: `/plugin install ${plugin}@${market.name}`,
};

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

const ORIGIN = "https://slate.amenophis.dev";

// The MCP tools on /mcp/, in plain words. The build fails when they are not exactly the tools the server registers.
const tools = JSON.parse(readFileSync(join(here, "src/tools.json"), "utf8"));
const listed = Object.values(tools).flatMap((group) => Object.keys(group)).sort();
const registered = [...readFileSync(join(root, "packages/mcp/src/tools.ts"), "utf8").matchAll(/^ {2}tool\(\s*"(\w+)"/gm)].map((m) => m[1]).sort();
const drift = [...registered.filter((t) => !listed.includes(t)).map((t) => `+${t}`), ...listed.filter((t) => !registered.includes(t)).map((t) => `-${t}`)];
if (drift.length) throw new Error(`site: src/tools.json is not what the MCP server registers: ${drift.join(" ")}`);
const toolsHtml = Object.entries(tools)
  .map(([title, group]) => `<h3>${esc(title)}</h3>\n<dl>\n${Object.entries(group).map(([name, text]) => `<div><dt><code>${name}</code></dt><dd>${esc(text)}</dd></div>`).join("\n")}\n</dl>`)
  .join("\n");

// Structured data, for search engines. `<` is escaped so no value can end the script element.
const jsonLd = (graph) => JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
const software = {
  "@type": "SoftwareApplication",
  "@id": `${ORIGIN}/#software`,
  name: "Slate",
  alternateName: cli.name,
  description: cli.description,
  url: `${ORIGIN}/`,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "macOS, Linux, Windows",
  softwareVersion: cli.version,
  softwareRequirements: "Node.js 22.13 or newer",
  downloadUrl: `https://www.npmjs.com/package/${cli.name}`,
  license: `https://github.com/${repo}/blob/main/LICENSE`,
  image: `${ORIGIN}/og.jpg`,
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  author: { "@type": "Person", name: "Amen Amouzou", url: "https://amenophis.dev" },
  sameAs: [`https://github.com/${repo}`, `https://www.npmjs.com/package/${cli.name}`],
};

const values = {
  ORIGIN,
  TOOLS: toolsHtml,
  TOOL_COUNT: String(registered.length),
  JSONLD: jsonLd([{ "@type": "WebSite", "@id": `${ORIGIN}/#site`, name: "Slate", alternateName: cli.name, url: `${ORIGIN}/` }, software]),
  STRATA: strataSvg(),
  HORIZON: String(HORIZON),
  ...Object.fromEntries(Object.entries(commands).map(([k, v]) => [k, esc(v)])),
  VERSION: esc(cli.version),
  NPM: esc(cli.name),
  REPO: repo,
  // The same account as .github/FUNDING.yml, which gives the repository its Sponsor button.
  SUPPORT: `https://ko-fi.com/${/^ko_fi: (\S+)/m.exec(readFileSync(join(root, ".github/FUNDING.yml"), "utf8"))[1]}`,
};

const fill = (text, vals) => {
  const done = text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => vals[k] ?? m);
  const left = done.match(/\{\{[A-Z_]+\}\}/);
  if (left) throw new Error(`site: ${left[0]} has no value`);
  return done;
};
const html = fill(readFileSync(join(here, "src/index.html"), "utf8"), values);

// The reading pages: src/pages/<name>.html is served at /<name>/, in the shell of src/page.html. Its first lines give
// the title and the description.
const shell = readFileSync(join(here, "src/page.html"), "utf8");
const pages = readdirSync(join(here, "src/pages")).sort().map((file) => {
  const name = file.replace(/\.html$/, "");
  const source = fill(readFileSync(join(here, "src/pages", file), "utf8"), values);
  const meta = (key) => {
    const found = new RegExp(`^<!-- ${key}: (.+) -->$`, "m").exec(source);
    if (!found) throw new Error(`site: ${file} has no ${key}`);
    return found[1];
  };
  const url = `${ORIGIN}/${name}/`;
  const title = meta("title");
  const description = meta("description");
  const article = { "@type": "TechArticle", headline: title.split(" | ")[0], description, url, image: `${ORIGIN}/og.jpg`, author: software.author, about: { "@id": software["@id"] } };
  const crumbs = { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Slate", item: `${ORIGIN}/` }, { "@type": "ListItem", position: 2, name: article.headline, item: url }] };
  const body = source.replace(/^<!-- .+ -->\n/gm, "");
  return { name, url, title, description, html: fill(shell, { ...values, TITLE: esc(title), DESCRIPTION: esc(description), URL: url, JSONLD: jsonLd([article, crumbs, software]), BODY: body }) };
});

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "fonts"), { recursive: true });
writeFileSync(join(out, "index.html"), html);
for (const page of pages) {
  mkdirSync(join(out, page.name));
  writeFileSync(join(out, page.name, "index.html"), page.html);
}
const urls = [`${ORIGIN}/`, ...pages.map((p) => p.url)];
writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(out, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
writeFileSync(
  join(out, "llms.txt"),
  `# Slate\n\n> ${cli.description}\n\nInstall: \`${commands.INSTALL} && ${commands.SERVICE}\`\nClaude Code: \`${commands.CLAUDE}\`\nCodex: \`${commands.CODEX}\`\n\n## Pages\n\n${pages.map((p) => `- [${p.title.split(" | ")[0]}](${p.url}): ${p.description}`).join("\n")}\n- [README](https://github.com/${repo}#readme): every feature and command\n`,
);
cpSync(join(here, "src/pages.css"), join(out, "pages.css"));
for (const f of ["404.html", "_headers", "og.jpg"]) cpSync(join(here, "src", f), join(out, f));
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
console.log(`site: dist/index.html, ${cli.name}@${cli.version}`);
