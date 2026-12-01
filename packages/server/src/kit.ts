import { type Artifact, parseDesign, sectionsOf } from "@slate/core";
import { renderFrame } from "@slate/mcp";
import { exportArtifact } from "./export.js";
import { inlineFonts } from "./fonts.js";

/**
 * A design as a kit to hand on: each frame as a file, in a folder per section. An SVG frame is there as SVG (its
 * Google Fonts inlined when the project allows the CDNs, so it draws offline) and as PNG at 1× and 2×; an HTML frame
 * as its page. index.html is the board as Download gives it, to see them all at once.
 */

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

export interface KitOptions {
  /** Only the frames marked chosen; all of them when none is. */
  chosen?: boolean;
  cdns: boolean;
}

export async function designKit(artifact: Artifact, options: KitOptions): Promise<{ path: string; body: Uint8Array }[]> {
  const design = parseDesign(artifact.content);
  const text = (s: string) => new TextEncoder().encode(s);
  const files: { path: string; body: Uint8Array }[] = [{ path: "index.html", body: text(exportArtifact(artifact)!.body) }];
  const anyChosen = design.frames.some((f) => f.chosen);
  const taken = new Set<string>(["index"]);
  for (const section of sectionsOf(design)) {
    const dir = section.name ? `${slug(section.name) || "section"}/` : "";
    for (const frame of section.frames) {
      if (options.chosen && anyChosen && !frame.chosen) continue;
      let base = `${dir}${slug(frame.name) || slug(frame.id) || "frame"}`;
      for (let n = 2; taken.has(base); n++) base = `${dir}${slug(frame.name) || "frame"}-${n}`;
      taken.add(base);
      if (frame.kind === "html") {
        files.push({ path: `${base}.html`, body: text(frame.content) });
        continue;
      }
      files.push({ path: `${base}.svg`, body: text(options.cdns ? await inlineFonts(frame.content) : frame.content) });
      for (const [suffix, scale] of [["", 1], ["@2x", 2]] as const) {
        const png = await renderFrame(frame, frame.width * scale, options.cdns);
        if (png) files.push({ path: `${base}${suffix}.png`, body: png });
      }
    }
  }
  return files;
}
