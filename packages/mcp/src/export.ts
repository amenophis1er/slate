import { type Artifact, type DesignFrame, parseDesign, parseSheet, parseSite, sectionsOf, siteFile } from "@slate/core";
import { zip } from "./zip.js";

/**
 * An artifact as one file to send to someone who has no slate: a design as a page of its frames, a sheet as a page
 * with its table, a web page as it is, a document as Markdown, a canvas as an Excalidraw file. (A site is a zip.)
 */
export interface Exported {
  body: string;
  type: string;
  ext: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const PAGE_STYLE = `
:root { color-scheme: light; --ink: #2b2925; --muted: #6f6a62; --line: #e4e0d8; --paper: #f6f4f0; }
* { box-sizing: border-box; }
body { margin: 0; padding: 40px 24px 64px; background: var(--paper); color: var(--ink); font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
main { max-width: 1280px; margin: 0 auto; }
h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: -0.01em; }
.meta { color: var(--muted); font-size: 13px; margin: 0 0 28px; }
.note { margin: -18px 0 28px; color: var(--ink); max-width: 72ch; }
`;

function page(title: string, meta: string, body: string, style: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${PAGE_STYLE}${style}</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="meta">${esc(meta)}</p>
${body}
</main>
</body>
</html>
`;
}

const BOX_W = 420;
const BOX_H = 320;

/** One frame in its own frame, as slate shows it: its content cannot reach the page or another frame's ids. */
function frameTile(frame: DesignFrame): string {
  const scale = Math.min(1, BOX_W / frame.width, BOX_H / frame.height);
  const w = Math.round(frame.width * scale);
  const h = Math.round(frame.height * scale);
  const doc =
    frame.kind === "html"
      ? frame.content
      : `<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}svg{display:block;width:100%;height:100%}</style>${frame.content}`;
  return `<figure class="tile${frame.chosen ? " chosen" : ""}">
<figcaption>${frame.chosen ? '<span class="star" title="Chosen">★</span> ' : ""}${esc(frame.name)}<span class="size">${frame.width} × ${frame.height}</span></figcaption>
<div class="stage" style="width:${w}px;height:${h}px"><iframe title="${esc(frame.name)}" sandbox="allow-scripts" srcdoc="${esc(doc)}" style="width:${frame.width}px;height:${frame.height}px;transform:scale(${scale})"></iframe></div>
${frame.note ? `<p>${esc(frame.note)}</p>` : ""}
</figure>`;
}

const DESIGN_STYLE = `
section { margin: 0 0 40px; }
section > h2 { font-size: 17px; margin: 0 0 2px; }
section > p { color: var(--muted); margin: 0 0 14px; }
.tiles { display: flex; flex-wrap: wrap; gap: 28px; align-items: flex-start; }
.tile { margin: 0; max-width: ${BOX_W}px; }
.tile figcaption { font-weight: 600; font-size: 13px; margin: 0 0 6px; display: flex; gap: 8px; align-items: baseline; }
.tile .size { color: var(--muted); font-weight: 400; font-size: 12px; margin-left: auto; }
.tile .star { color: #c58a10; }
.tile p { color: var(--muted); font-size: 13px; margin: 6px 0 0; }
.stage { background: #fff; border: 1px solid var(--line); overflow: hidden; }
.chosen .stage { outline: 2px solid #c58a10; outline-offset: 2px; }
.stage iframe { border: 0; display: block; transform-origin: 0 0; }
`;

function designPage(artifact: Artifact, meta: string): string {
  const design = parseDesign(artifact.content);
  const sections = sectionsOf(design)
    .map(
      (s) => `<section>
${s.name ? `<h2>${esc(s.name)}</h2>` : ""}${s.note ? `<p>${esc(s.note)}</p>` : ""}
<div class="tiles">
${s.frames.map(frameTile).join("\n")}
</div>
</section>`,
    )
    .join("\n");
  const count = design.frames.length === 1 ? "1 frame" : `${design.frames.length} frames`;
  return page(artifact.title, `${meta} · ${count}`, `${design.note ? `<p class="note">${esc(design.note)}</p>` : ""}${sections}`, DESIGN_STYLE);
}

const SHEET_STYLE = `
.wrap { overflow-x: auto; background: #fff; border: 1px solid var(--line); }
table { border-collapse: collapse; font-size: 14px; min-width: 100%; }
th, td { border-bottom: 1px solid var(--line); padding: 7px 12px; text-align: left; vertical-align: top; }
th { background: #faf9f6; font-weight: 600; position: sticky; top: 0; }
td.number { text-align: right; font-variant-numeric: tabular-nums; }
td.checkbox { text-align: center; }
tr:last-child td { border-bottom: 0; }
`;

function sheetPage(artifact: Artifact, meta: string): string {
  const sheet = parseSheet(artifact.content);
  const cell = (v: unknown, type: string) => (v === null || v === undefined ? "" : type === "checkbox" ? (v ? "✓" : "") : esc(String(v)));
  const head = sheet.columns.map((c) => `<th>${esc(c.name)}</th>`).join("");
  const rows = sheet.rows.map((r) => `<tr>${sheet.columns.map((c, i) => `<td class="${c.type}">${cell(r[i], c.type)}</td>`).join("")}</tr>`).join("\n");
  const count = sheet.rows.length === 1 ? "1 row" : `${sheet.rows.length} rows`;
  return page(artifact.title, `${meta} · ${count}`, `<div class="wrap"><table><thead><tr>${head}</tr></thead><tbody>\n${rows}\n</tbody></table></div>`, SHEET_STYLE);
}

/** The file to download for this artifact; null for a site, which downloads as a zip. */
export function exportArtifact(artifact: Artifact): Exported | null {
  const meta = `${artifact.key ?? artifact.id}, revision ${artifact.revision}, ${new Date(artifact.updatedAt).toISOString().slice(0, 10)}`;
  switch (artifact.kind) {
    case "design":
      return { body: designPage(artifact, meta), type: "text/html; charset=utf-8", ext: "html" };
    case "sheet":
      return { body: sheetPage(artifact, meta), type: "text/html; charset=utf-8", ext: "html" };
    case "html":
      return { body: artifact.content, type: "text/html; charset=utf-8", ext: "html" };
    case "canvas":
      return { body: artifact.content, type: "application/json; charset=utf-8", ext: "excalidraw" };
    case "markdown":
      return { body: artifact.content, type: "text/markdown; charset=utf-8", ext: "md" };
    default:
      return null;
  }
}

/** The file name an artifact downloads under, without its extension: its title in lowercase words, else its key. */
export function artifactFileName(artifact: Artifact): string {
  return artifact.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || (artifact.key ?? "artifact").toLowerCase();
}

export interface ArtifactFile {
  name: string;
  ext: string;
  type: string;
  body: string | Uint8Array;
}

/** The artifact as the one file Download gives, and export_artifact writes: exportArtifact's file, or a site's files as a zip. */
export function artifactFile(artifact: Artifact): ArtifactFile {
  const name = artifactFileName(artifact);
  const file = exportArtifact(artifact);
  if (file) return { name, ...file };
  const site = parseSite(artifact.content);
  const files = Object.keys(site.files)
    .sort()
    .map((path) => ({ path, body: siteFile(site, path)!.body }))
    .map((f) => ({ path: f.path, body: typeof f.body === "string" ? new TextEncoder().encode(f.body) : f.body }));
  return { name, ext: "zip", type: "application/zip", body: zip(files, new Date(artifact.updatedAt)) };
}
