import type { DesignFrame, Sheet } from "@slate/core";

/** What GET /api/artifacts/:id/print answers (packages/server/src/print.ts). */
export interface PrintData {
  kind: "markdown" | "sheet" | "canvas" | "design";
  key: string | null;
  title: string;
  revision: number;
  updatedAt: string;
  /** Whether pages may load from the public CDNs. */
  cdns: boolean;
  /** A document's markdown, or a canvas's scene. */
  content?: string;
  sheet?: Sheet;
  design?: { note: string | null; frames: PrintFrame[] };
}

export interface PrintFrame extends Pick<DesignFrame, "id" | "name" | "kind" | "width" | "height" | "content" | "note" | "section" | "chosen"> {
  /** An HTML frame as slate's browser drew it, or why it could not; neither when the reader's own browser prints it. */
  image?: string;
  problem?: string;
}

/** The line at the foot of every page. */
export function footer(data: Pick<PrintData, "key" | "revision" | "updatedAt">): string {
  const date = new Date(data.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return [...(data.key ? [data.key] : []), `revision ${data.revision}`, date].join("  ·  ");
}
