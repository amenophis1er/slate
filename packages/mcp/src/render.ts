import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Design, type DesignFrame, slateHome } from "@slate/core";
import { findBrowser, noBrowser } from "./browser.js";
import { type Shot, drawPages } from "./screenshot.js";

/**
 * Pictures of a design's frames for an agent, which otherwise cannot see what slate shows: each SVG frame is drawn
 * with the system's fonts (and its Google Fonts, when the project allows the CDNs), then the frames are laid out on
 * one sheet with their names, as the board shows them. HTML frames are drawn by the browser on the machine; without
 * one their cell says so.
 */

/** At most this many pictures on one sheet; the frames left out are named in the result's text. */
export const MAX_SHEET_FRAMES = 9;
/** What may be sent in a tool's result; base64 makes it a third more. */
const MAX_SHEET_BYTES = 2 * 1024 * 1024;
const CELL = 360;
const ONE = 640;
/** A page has text to read, so it gets more room; the height is a phone's, which would else be drawn very small. */
const PAGE_CELL = 480;
const PAGE_CELL_H = 640;
const ONE_PAGE = 1000;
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

/** One picture on the sheet: a frame at its own size, or a page at another width. */
interface Tile {
  frame: DesignFrame;
  width: number;
  height: number;
  label: string;
}

/** The screens the UI shows a page on (ScreenSwitch): a phone's height for a narrow page, a tablet's, else a desktop's. */
const heightFor = (width: number) => (width <= 500 ? 844 : width <= 1000 ? 1180 : 900);

function tilesOf(frame: DesignFrame, widths: number[]): Tile[] {
  const name = `${frame.name}${frame.chosen ? " ✓" : ""}  ·  ${frame.id}`;
  const others = frame.kind === "html" ? [...new Set(widths)].filter((w) => w !== frame.width) : [];
  return [
    { frame, width: frame.width, height: frame.height, label: others.length > 0 ? `${name}  ·  ${frame.width} px` : name },
    ...others.map((width) => ({ frame, width, height: heightFor(width), label: `${name}  ·  ${width} px` })),
  ];
}

export interface FrameSheet {
  png: Buffer;
  /** The frames on it. */
  frames: DesignFrame[];
  /** What could not be drawn, and what to do about it; null when all was. */
  problem: string | null;
}

/**
 * One PNG of these frames: a single one large, several on a grid of up to three columns, each with its name under
 * it. A page is drawn at each of `widths` too. Null when the renderer is not available here.
 */
export async function renderFrames(frames: DesignFrame[], cdns: boolean, widths: number[] = []): Promise<FrameSheet | null> {
  const Render = await renderer();
  if (!Render || frames.length === 0) return null;
  const shown: Tile[] = [];
  const included: DesignFrame[] = [];
  for (const frame of frames) {
    const tiles = tilesOf(frame, widths);
    if (shown.length > 0 && shown.length + tiles.length > MAX_SHEET_FRAMES) break;
    shown.push(...tiles);
    included.push(frame);
  }
  const pages = shown.some((t) => t.frame.kind === "html");
  const cols = Math.min(3, shown.length);
  const box = shown.length === 1 ? (pages ? ONE_PAGE : ONE) : pages ? PAGE_CELL : CELL;
  const boxH = shown.length > 1 && pages ? PAGE_CELL_H : box;
  const fit = shown.map((t) => {
    const scale = Math.min(box / t.width, boxH / t.height);
    return { w: Math.max(1, Math.round(t.width * scale)), h: Math.max(1, Math.round(t.height * scale)), scale };
  });
  const rows: number[] = [];
  for (let i = 0; i < shown.length; i += cols) rows.push(Math.max(...fit.slice(i, i + cols).map((s) => s.h)));
  const width = GAP + cols * (box + GAP);
  const height = GAP + rows.reduce((a, h) => a + h + CAPTION + GAP, 0);

  // The pages, all in one run of the browser, at the size they have on the sheet.
  const browser = pages ? findBrowser() : null;
  const drawn = new Map<Tile, Buffer | string>();
  if (browser) {
    const html = shown.map((t, i) => ({ t, scale: fit[i]!.scale })).filter(({ t }) => t.frame.kind === "html");
    const shots: Shot[] = html.map(({ t, scale }) => ({ content: t.frame.content, width: t.width, height: t.height, scale }));
    (await drawPages(browser, shots, cdns)).forEach((r, i) => drawn.set(html[i]!.t, r));
  }

  const cells: string[] = [];
  let y = GAP;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const tile = shown[i];
      if (!tile) break;
      const { frame } = tile;
      const { w, h } = fit[i]!;
      const x = GAP + c * (box + GAP) + Math.round((box - w) / 2);
      // An SVG is drawn at twice the size it is shown, so it stays sharp.
      const png = frame.kind === "svg" ? await drawSvg(Render, frame.content, w * 2, cdns) : drawn.get(tile);
      cells.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#dcd8d0"/>`);
      if (png && typeof png !== "string") cells.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/png;base64,${png.toString("base64")}"/>`);
      else
        cells.push(
          `<text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="14" fill="#8a857c">${frame.kind === "html" ? "HTML frame: not drawn" : "Could not draw this SVG"}</text>`,
        );
      cells.push(
        `<text x="${GAP + c * (box + GAP)}" y="${y + h + 22}" font-family="Helvetica, Arial, sans-serif" font-size="15" fill="#2b2925">${esc(clip(tile.label, box / 7.5))}</text>`,
      );
    }
    y += rows[r]! + CAPTION + GAP;
  }
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#f4f2ee"/>${cells.join("")}</svg>`;
  let png = await drawSvg(Render, sheet, width, false);
  // Photos make a large PNG, which costs an agent much and may be refused: it is made smaller, not left out.
  for (let scale = 0.75; png && png.length > MAX_SHEET_BYTES && scale > 0.2; scale *= 0.75) png = await drawSvg(Render, sheet, width * scale, false);
  if (!png) return null;
  const failed = [...drawn].filter((d): d is [Tile, string] => typeof d[1] === "string").map(([t, why]) => `'${t.frame.id}' at ${t.width} px was not drawn: ${why}.`);
  return { png, frames: included, problem: pages && !browser ? `HTML frames are not drawn: ${noBrowser()}` : failed.length > 0 ? failed.join(" ") : null };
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
