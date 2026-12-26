import { type Artifact, parseDesign, sectionsOf } from "@slate/core";
import { exportArtifact, renderFrame, zip } from "@slate/mcp";
import { inlineFonts } from "./fonts.js";

/**
 * A design as a kit to hand on: each frame as a file, in folders by section. An SVG frame is there as SVG (its
 * Google Fonts inlined when the project allows the CDNs, so it draws offline) and as PNG at 1× and 2×; an HTML frame
 * as its page. A folder per section when the frames are in several. index.html is the board as Download gives it, to see them all at once.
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

/** The kit as one file. */
export async function designKitZip(artifact: Artifact, options: KitOptions): Promise<Uint8Array> {
  return zip(await designKit(artifact, options), new Date(artifact.updatedAt));
}

export async function designKit(artifact: Artifact, options: KitOptions): Promise<{ path: string; body: Uint8Array }[]> {
  const design = parseDesign(artifact.content);
  const text = (s: string) => new TextEncoder().encode(s);
  const files: { path: string; body: Uint8Array }[] = [{ path: "index.html", body: text(exportArtifact(artifact)!.body) }];
  const anyChosen = design.frames.some((f) => f.chosen);
  const included = (f: { chosen: boolean }) => !options.chosen || !anyChosen || f.chosen;
  const sections = sectionsOf(design).filter((s) => s.frames.some(included));
  // A folder per section only when there are several: one alone would only be a folder to open.
  const folders = sections.length > 1;
  const taken = new Set<string>(["index"]);
  for (const section of sections) {
    const dir = folders && section.name ? `${slug(section.name) || "section"}/` : "";
    for (const frame of section.frames) {
      if (!included(frame)) continue;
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
