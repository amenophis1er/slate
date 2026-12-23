import { exportToSvg } from "@excalidraw/excalidraw";
import { useEffect, useState } from "react";
import { readScene } from "../canvas";
import { drawn } from "../canvasdraw";
import type { PrintData } from "./data";
import { type Paper, landscape } from "./paper";
import { waitFor } from "./ready";

/** No more than this times its own size: a small drawing is not blown up to fill the page. */
const MAX_SCALE = 1.5;
/** The title over it. */
const HEAD = 52;

async function draw(content: string): Promise<SVGSVGElement | null> {
  const scene = readScene(content);
  if (scene.elements.length === 0) return null;
  const background = scene.appState.viewBackgroundColor;
  const make = () =>
    exportToSvg({
      elements: drawn(scene.elements) as never,
      appState: { exportBackground: typeof background === "string" && !/^(?:#fff(?:fff)?|white|transparent)$/i.test(background), viewBackgroundColor: background as string, exportWithDarkMode: false },
      files: scene.files as never,
      exportPadding: 4,
    });
  // An agent's labels are measured as they are completed, so once more when their font, which the first drawing carries, is in the page.
  const first = await make();
  const fonts = document.createElement("style");
  fonts.textContent = [...first.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  document.head.append(fonts);
  await Promise.all([...document.fonts].map((f) => f.load().catch(() => undefined)));
  return make();
}

/** A drawing on one page, on its side when it is wider than high, scaled to the room there is. */
export default function PrintCanvas({ data, paper }: { data: PrintData; paper: Paper }) {
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  useEffect(() => waitFor(draw(data.content ?? "").then(setSvg, (err: unknown) => Promise.reject(new Error(`the drawing could not be drawn: ${err instanceof Error ? err.message : String(err)}`)))), []);
  const width = Number(svg?.getAttribute("width")) || 1;
  const height = Number(svg?.getAttribute("height")) || 1;
  const sideways = width > height;
  const room = sideways ? landscape(paper) : paper;
  const scale = Math.min(MAX_SCALE, room.width / width, (room.height - HEAD) / height);
  if (svg) {
    svg.setAttribute("viewBox", svg.getAttribute("viewBox") ?? `0 0 ${width} ${height}`);
    svg.setAttribute("width", String(width * scale));
    svg.setAttribute("height", String(height * scale));
  }
  return (
    <main className="canvas" data-sideways={sideways || undefined} style={{ width: room.width }}>
      <h1 className="title">{data.title}</h1>
      {svg ? <div className="drawing" ref={(el) => el?.replaceChildren(svg)} /> : <p className="empty">This drawing is empty.</p>}
    </main>
  );
}
