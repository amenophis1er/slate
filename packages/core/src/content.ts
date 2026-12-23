// What is kept of an artifact's content, by its kind. It has its own entry (@slate/core/content), so that the page reads
// a text as the server does, without the rest of core.
import { parseCanvas, serializeCanvas } from "./canvas.js";
import { parseDesign, serializeDesign } from "./design.js";
import { parseSheet, serializeSheet } from "./sheet.js";
import { parseSite, serializeSite } from "./site.js";

/** The content in the canonical form of its kind, which is what is stored; fails when it is not of that kind. */
export function canonical(kind: string, content: string): string {
  if (kind === "sheet") return serializeSheet(parseSheet(content));
  if (kind === "canvas") return serializeCanvas(parseCanvas(content));
  if (kind === "design") return serializeDesign(parseDesign(content));
  if (kind === "site") return serializeSite(parseSite(content));
  return content;
}
