import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { type Artifact, PDF_LIMIT_MS, type Services, SlateError, invalid, parseDesign, parseSheet, sectionsOf } from "@slate/core";
import {
  type Answer,
  type Answerer,
  BUSY,
  Browser,
  BrowserError,
  type BrowserInfo,
  CDN_HOSTS,
  FONT_HOSTS,
  NOT_STARTED,
  SHOT_LIMITS,
  type ShotLimits,
  drawPages,
  findBrowser,
  noBrowser,
  oneAtATime,
  outOfTime,
  recall,
  remember,
  within,
} from "@slate/mcp";
import { inlineFonts } from "./fonts.js";
import { OWN_FRAMES } from "./sites.js";

/**
 * An artifact as a PDF: the UI's print layout (packages/ui/src/print, built as print.html), turned into a PDF by the
 * browser that draws HTML frames. That browser reaches no network, slate's own server included, so the page, its
 * files and the artifact are handed to it here. Without a browser, the reader's own opens the same page and prints it.
 */

export interface PrintOptions {
  /** Whether the project lets pages load from the public CDNs. */
  cdns: boolean;
  /** A design's chosen frames only; all of them when none is chosen. */
  chosen?: boolean;
}

/** What the print layout is given: the artifact as it is laid out (UI: src/print/data.ts), and apart from it the pictures it names. */
export interface PrintInput {
  data: Record<string, unknown>;
  pictures: Buffer[];
  /** The names of the frames that could not be drawn: their pages say why. */
  missing: string[];
}

/** Where the layout finds a design's pages: each a file, since as text in the artifact they would take the browser too long to read. */
const PICTURES = "/api/pictures/";
/** How long a page's picture is at most: sharp on paper, which it fills with some 200 dots to the inch. */
const PICTURE_PX = 2200;
/** For drawing a design's pages, in one go, the wait for the browser included; those drawn are kept, so another go starts from there. */
const DRAW_MS = 90_000;
/** For laying out one PDF once its turn has come: a long document with many diagrams takes a while. */
const PDF_MS = 60_000;
/** For its turn to come. */
const WAIT_MS = PDF_LIMIT_MS - DRAW_MS - SHOT_LIMITS.startMs - PDF_MS;

/** The artifact for the print layout. A design's pages are drawn first when there is a `browser`. */
export async function printData(artifact: Artifact, options: PrintOptions, browser: BrowserInfo | null = null, limits: ShotLimits = { ...SHOT_LIMITS, totalMs: DRAW_MS }): Promise<PrintInput> {
  const { kind, key, title, revision, updatedAt, content } = artifact;
  const data = { kind, key, title, revision, updatedAt, cdns: options.cdns };
  switch (kind) {
    case "markdown":
    case "canvas":
      return { data: { ...data, content }, pictures: [], missing: [] };
    case "sheet":
      return { data: { ...data, sheet: parseSheet(content) }, pictures: [], missing: [] };
    case "design": {
      const design = parseDesign(content);
      const all = sectionsOf(design).flatMap((s) => s.frames);
      const some = options.chosen && all.some((f) => f.chosen) ? all.filter((f) => f.chosen) : all;
      const pages = some.filter((f) => f.kind === "html");
      const drawn = browser && pages.length > 0 ? await drawPages(browser, pages.map((f) => ({ content: f.content, width: f.width, height: f.height, scale: Math.min(2, PICTURE_PX / Math.max(f.width, f.height)), jpeg: true })), options.cdns, limits, true) : [];
      // Not a PDF with holes in it.
      if (drawn.some(outOfTime)) {
        const done = drawn.filter((d) => typeof d !== "string").length;
        const why = drawn.find((d) => d === BUSY || d === NOT_STARTED);
        if (done === 0 && typeof why === "string") throw new SlateError("browser", why);
        throw new SlateError("browser", `${done} of the ${drawn.length} pages are drawn, and the time for it is over; ask again, which goes on from there, or export the chosen frames only`);
      }
      const missing = pages.filter((_, i) => typeof drawn[i] === "string").map((f) => f.name);
      const pictures: Buffer[] = [];
      const frames = await Promise.all(
        some.map(async ({ id, name, kind, width, height, note, section, chosen, content }) => ({ id, name, kind, width, height, note, section, chosen, content: kind === "svg" && options.cdns ? await inlineFonts(content) : content })),
      );
      const laid = frames.map((f, i) => {
        const image = drawn[pages.indexOf(some[i]!)];
        if (image === undefined) return f;
        return typeof image === "string" ? { ...f, content: "", problem: image } : { ...f, content: "", image: `${PICTURES}${pictures.push(image) - 1}` };
      });
      return { data: { ...data, design: { note: design.note, frames: laid } }, pictures, missing };
    }
    default:
      throw invalid(`${key ?? artifact.id} is a ${kind === "site" ? "site" : "web page"}, which slate does not make a PDF of; open it in a browser and print it from there`);
  }
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
/** The address the layout has in slate's browser: nobody's, and answered from here. */
const ORIGIN = "https://print.slate.invalid";

/** The layout is slate's own code, but what it lays out is not: it may load its own files, and the project's CDNs. */
function printCsp(cdns: boolean): string {
  const hosts = cdns ? ` ${CDN_HOSTS.join(" ")}` : "";
  return [
    "default-src 'none'",
    // Excalidraw packs a drawing's fonts with WebAssembly.
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${hosts}`,
    "font-src 'self' data:",
    "connect-src 'self' data:",
    // A design's pages, which the reader's own browser shows live: each at an address with a policy of its own.
    "frame-src 'self'",
    "form-action 'none'",
    "base-uri 'none'",
    OWN_FRAMES,
  ].join("; ");
}

/** What the layout is served with to the reader's own browser: the same policy, by the project of the artifact asked for. */
export function printHeaders(services: Services, ref: string): Record<string, string> {
  let cdns = false;
  try {
    cdns = services.projects.get(services.artifacts.get(ref).projectId).artifactCdns;
  } catch {
    // None such, which the layout says itself.
  }
  // Not kept: what the project allows may change.
  return { "Content-Security-Policy": printCsp(cdns), "Cache-Control": "no-store" };
}

/** Answers the layout's requests: the artifact and its pictures from memory, its scripts, styles and fonts from the built UI. */
export function printAnswer({ data, pictures }: Pick<PrintInput, "data" | "pictures">, uiDir: string, cdns: boolean): Answerer {
  const hosts = new Set(cdns ? [...CDN_HOSTS, ...FONT_HOSTS] : []);
  const notFound: Answer = { status: 404, headers: {}, body: "" };
  return (given) => {
    if (!URL.canParse(given)) return null;
    const url = new URL(given);
    if (url.origin !== ORIGIN) return hosts.has(url.origin) ? "network" : null;
    if (url.pathname.startsWith(PICTURES)) {
      const picture = pictures[Number(url.pathname.slice(PICTURES.length))];
      return picture ? { headers: { "Content-Type": "image/jpeg" }, body: picture } : notFound;
    }
    if (url.pathname.startsWith("/api/")) return { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
    try {
      // A document may name any address, one that cannot be decoded too.
      const file = path.join(uiDir, decodeURIComponent(url.pathname));
      if (!file.startsWith(uiDir + path.sep)) return null;
      const headers: Record<string, string> = { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" };
      if (file.endsWith(".html")) headers["Content-Security-Policy"] = printCsp(cdns);
      return { headers, body: readFileSync(file) };
    } catch {
      return notFound;
    }
  };
}

const READY = `new Promise((resolve) => {
  const root = document.documentElement;
  const look = () => root.dataset.print && resolve(root.dataset.print === "ready" ? "" : root.innerText || "the layout failed");
  new MutationObserver(look).observe(root, { attributes: true });
  look();
})`;

/** What the reader is told of frames that could not be drawn, or null. It names some: it goes in a header. */
export function missingNote(names: string[]): string | null {
  if (names.length === 0) return null;
  const some = names.slice(0, 8).map((n) => ([...n].length > 60 ? `${[...n].slice(0, 59).join("")}…` : n));
  const more = names.length - some.length;
  const [frames, pages] = names.length === 1 ? ["1 frame", "Its page says"] : [`${names.length} frames`, "Their pages say"];
  return `The PDF is missing ${frames} that could not be drawn: ${some.join(", ")}${more > 0 ? ` and ${more} more` : ""}. ${pages} why.`;
}

/** The artifact as a PDF, and the names of a design's frames that could not be drawn. Fails with the code `browser` when there is none, or it could not. */
export async function artifactPdf(artifact: Artifact, options: PrintOptions, uiDir: string): Promise<{ body: Buffer; missing: string[] }> {
  const browser = findBrowser();
  // What cannot be printed says so first: a browser would not help.
  if (artifact.kind === "html" || artifact.kind === "site") await printData(artifact, options);
  if (!browser) throw new SlateError("browser", `a PDF needs a browser, and ${noBrowser()}`);
  const input = await printData(artifact, options, browser);
  const { missing } = input;
  const hash = createHash("sha256").update(`pdf\n${browser.path}\n${JSON.stringify(input.data)}`);
  for (const picture of input.pictures) hash.update(picture);
  const key = hash.digest("hex");
  const made = recall(key);
  if (made) return { body: made, missing };
  const failed = (err: unknown) => (err instanceof BrowserError ? new SlateError("browser", `${browser.name} could not make the PDF: ${err.message}`) : err);
  const make = async () => {
    const run = new Browser(browser, options.cdns);
    try {
      await within(SHOT_LIMITS.startMs, NOT_STARTED, Promise.race([run.ready, run.ended]));
      const work = async () => {
        const page = await run.open(`${ORIGIN}/print.html?artifact=${encodeURIComponent(artifact.id)}`, { width: 1200, height: 900 }, printAnswer(input, uiDir, options.cdns));
        await page.loaded;
        const { result, exceptionDetails } = await page.send("Runtime.evaluate", { expression: READY, awaitPromise: true, returnByValue: true });
        if (exceptionDetails || result.value) throw new BrowserError(result?.value || "the layout failed");
        // The page says its own paper, margins and the line at its foot. Headings become the PDF's outline.
        const pdf = await page.send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true, generateTaggedPDF: true, generateDocumentOutline: true });
        return { body: Buffer.from(pdf.data, "base64"), whole: !page.missed };
      };
      const { body, whole } = await within(PDF_MS, `it is too much to lay out in ${PDF_MS / 1000} s; ${artifact.kind === "design" ? "export the chosen frames only, or make it two boards" : "split it in two"}`, Promise.race([work(), run.ended]));
      if (whole) remember(key, body);
      return { body, missing };
    } finally {
      run.close();
    }
  };
  return oneAtATime(make, WAIT_MS).catch((err: unknown) => Promise.reject(failed(err)));
}
