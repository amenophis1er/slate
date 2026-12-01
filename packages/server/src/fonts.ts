import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { slateHome } from "@slate/core";

/**
 * A frame's Google Fonts, inlined: each `@import url('https://fonts.googleapis.com/css2?...')` becomes the
 * stylesheet it names, with every font file in it as a data: URI. A browser draws an SVG through an image with no
 * network, so a PNG made that way otherwise falls back to a system font.
 */

const IMPORT = /@import\s+(?:url\(\s*)?["']?(https:\/\/fonts\.googleapis\.com\/css2?\?(?:&amp;|[^'"()\s;])+)["']?\s*\)?\s*;?/g;
// A browser's user agent, so Google serves WOFF2, which the browser reads and which is the smallest.
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
// The subsets a design's text is in; the others (cyrillic, greek, vietnamese…) would only weigh the PNG down.
const SUBSETS = new Set(["latin", "latin-ext"]);

const sheets = new Map<string, Promise<string>>();

async function fontFile(url: string): Promise<string> {
  const dir = path.join(slateHome(), "cache", "fonts");
  const ext = path.extname(new URL(url).pathname).slice(1) || "woff2";
  const file = path.join(dir, `${createHash("sha256").update(url).digest("hex").slice(0, 24)}.${ext}`);
  if (!existsSync(file)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const type = ext === "ttf" ? "font/ttf" : ext === "woff" ? "font/woff" : "font/woff2";
  return `data:${type};base64,${readFileSync(file).toString("base64")}`;
}

/** The stylesheet a Google Fonts address names, its fonts inlined; the latin subsets only, when it is split. */
function inlineSheet(cssUrl: string): Promise<string> {
  let found = sheets.get(cssUrl);
  if (!found) {
    found = (async () => {
      const res = await fetch(cssUrl.replaceAll("&amp;", "&"), { headers: { "User-Agent": BROWSER }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`${cssUrl}: ${res.status}`);
      const css = await res.text();
      // Blocks are each preceded by their subset's name: /* latin */ @font-face {...}
      const blocks = [...css.matchAll(/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?(@font-face\s*\{[^}]*\})/g)];
      const split = blocks.some((b) => b[1]);
      const kept = blocks.filter((b) => !split || SUBSETS.has(b[1] ?? ""));
      const out: string[] = [];
      for (const b of kept) {
        let block = b[2]!;
        for (const m of block.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)) block = block.replace(m[1]!, await fontFile(m[1]!));
        out.push(block);
      }
      return out.join("\n");
    })().catch((err: unknown) => {
      sheets.delete(cssUrl);
      throw err;
    });
    sheets.set(cssUrl, found);
  }
  return found;
}

/** The SVG with its Google Fonts imports replaced by the fonts themselves. One that cannot be fetched is left as it was. */
export async function inlineFonts(svg: string): Promise<string> {
  const urls = [...new Set([...svg.matchAll(IMPORT)].map((m) => m[1]!))];
  if (urls.length === 0) return svg;
  const inlined = new Map<string, string>();
  await Promise.all(
    urls.map(async (u) => {
      try {
        inlined.set(u, await inlineSheet(u));
      } catch {
        // Offline, or Google refused: the system fallback draws it, as before.
      }
    }),
  );
  return svg.replace(IMPORT, (whole, url: string) => inlined.get(url) ?? whole);
}
