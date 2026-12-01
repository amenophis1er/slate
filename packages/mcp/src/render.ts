import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Design, type DesignFrame, slateHome } from "@slate/core";

/**
 * Pictures of a design's frames for an agent, which otherwise cannot see what slate shows: each SVG frame is drawn
 * with the system's fonts (and its Google Fonts, when the project allows the CDNs), then the frames are laid out on
 * one sheet with their names, as the board shows them. HTML frames are not drawn: their cell says so.
 */

/** At most this many frames on one sheet; the rest are named in the result's text. */
export const MAX_SHEET_FRAMES = 9;
const CELL = 360;
const ONE = 640;
const GAP = 24;
const CAPTION = 34;

type Resvg = typeof import("@resvg/resvg-js").Resvg;
let resvg: Promise<Resvg | null> | null = null;
/** The renderer is a native module: loaded on first use, and missing on a platform it has no build for. */
function renderer(): Promise<Resvg | null> {
  resvg ??= import("@resvg/resvg-js").then(
    (m) => m.Resvg,
    () => null,
  );
  return resvg;
}

const FONT_CSS = /https:\/\/fonts\.googleapis\.com\/css2?\?(?:&amp;|[^'"()\s;])+/g;
const fontFiles = new Map<string, Promise<string[]>>();

/** The TrueType files a Google Fonts stylesheet names, downloaded once into $SLATE_HOME/cache/fonts. */
function googleFonts(cssUrl: string): Promise<string[]> {
  let found = fontFiles.get(cssUrl);
  if (!found) {
    found = (async () => {
      const dir = path.join(slateHome(), "cache", "fonts");
      // Without a browser's user agent Google serves TrueType, which the renderer reads.
      const css = await (await fetch(cssUrl.replaceAll("&amp;", "&"), { signal: AbortSignal.timeout(5000) })).text();
      const files: string[] = [];
      for (const m of css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/g)) {
        const file = path.join(dir, `${createHash("sha256").update(m[1]!).digest("hex").slice(0, 24)}.ttf`);
        if (!existsSync(file)) {
          const res = await fetch(m[1]!, { signal: AbortSignal.timeout(10000) });
          if (!res.ok) continue;
          mkdirSync(dir, { recursive: true });
          writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        }
        files.push(file);
      }
      return files;
    })().catch(() => {
      fontFiles.delete(cssUrl);
      return [];
    });
    fontFiles.set(cssUrl, found);
  }
  return found;
}

async function drawSvg(Render: Resvg, content: string, width: number, cdns: boolean): Promise<Buffer | null> {
  const fonts = cdns ? (await Promise.all([...new Set(content.match(FONT_CSS) ?? [])].map(googleFonts))).flat() : [];
  try {
    const r = new Render(content, {
      fitTo: { mode: "width", value: Math.max(1, Math.round(width)) },
      font: { loadSystemFonts: true, fontFiles: fonts, defaultFontFamily: "Helvetica", sansSerifFamily: "Helvetica", serifFamily: "Times New Roman", monospaceFamily: "Courier New" },
      logLevel: "off",
    });
    return r.render().asPng();
  } catch {
    return null;
  }
}

/** One SVG frame as a PNG `width` pixels wide; null when it cannot be drawn here (an HTML frame, no renderer). */
export async function renderFrame(frame: DesignFrame, width: number, cdns: boolean): Promise<Buffer | null> {
  const Render = await renderer();
  if (!Render || frame.kind !== "svg") return null;
  return drawSvg(Render, frame.content, width, cdns);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * One PNG of these frames: a single frame large, several on a grid of up to three columns, each with its name under
 * it. Null when the renderer is not available here.
 */
export async function renderFrames(frames: DesignFrame[], cdns: boolean): Promise<Buffer | null> {
  const Render = await renderer();
  if (!Render || frames.length === 0) return null;
  const shown = frames.slice(0, MAX_SHEET_FRAMES);
  const cols = shown.length === 1 ? 1 : Math.min(3, shown.length);
  const box = shown.length === 1 ? ONE : CELL;
  const fit = shown.map((f) => {
    const scale = Math.min(box / Math.max(1, f.width), box / Math.max(1, f.height));
    return { w: Math.max(1, f.width * scale), h: Math.max(1, f.height * scale) };
  });
  const rows: number[] = [];
  for (let i = 0; i < shown.length; i += cols) rows.push(Math.max(...fit.slice(i, i + cols).map((s) => s.h)));
  const width = GAP + cols * (box + GAP);
  const height = GAP + rows.reduce((a, h) => a + h + CAPTION + GAP, 0);

  const cells: string[] = [];
  let y = GAP;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const frame = shown[i];
      if (!frame) break;
      const { w, h } = fit[i]!;
      const x = GAP + c * (box + GAP) + (box - w) / 2;
      // Drawn at twice the size it is shown, so it stays sharp.
      const png = frame.kind === "svg" ? await drawSvg(Render, frame.content, w * 2, cdns) : null;
      cells.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#dcd8d0"/>`);
      if (png) cells.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/png;base64,${png.toString("base64")}"/>`);
      else
        cells.push(
          `<text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#8a857c">${frame.kind === "html" ? "HTML frame: not drawn here" : "Could not draw this SVG"}</text>`,
        );
      const label = `${frame.name}${frame.chosen ? " ✓" : ""}  ·  ${frame.id}`;
      cells.push(
        `<text x="${GAP + c * (box + GAP)}" y="${y + h + 22}" font-family="Helvetica, Arial, sans-serif" font-size="15" fill="#2b2925">${esc(clip(label, box / 7.5))}</text>`,
      );
    }
    y += rows[r]! + CAPTION + GAP;
  }
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f4f2ee"/>${cells.join("")}</svg>`;
  return drawSvg(Render, sheet, width, false);
}

/** The frames an update drew anew: the ones it added, and the ones its ops redrew, in board order. */
export function touchedFrames(before: Design | null, after: Design, ops: { op: string; frame?: unknown }[] | undefined): DesignFrame[] {
  if (!before || !ops) return after.frames;
  const had = new Set(before.frames.map((f) => f.id));
  const named = new Set<string>();
  for (const op of ops) {
    if (typeof op.frame !== "string") continue;
    // Only ops that change what a frame looks like; a rename, a note or a choice does not.
    const draws = op.op === "restore_iteration" || (op.op === "update_frame" && typeof (op as { content?: unknown }).content === "string");
    const old = before.frames.find((f) => f.id === op.frame || f.name === op.frame);
    if (old && draws) named.add(old.id);
  }
  return after.frames.filter((f) => !had.has(f.id) || named.has(f.id));
}
