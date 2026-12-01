import type { Design, DesignFrame } from "./api";

const EMPTY: Design = { note: null, sections: [], frames: [] };

/** The board in an artifact's content, which the server keeps in one form; an unreadable one shows as empty. */
export function readDesign(content: string): Design {
  try {
    const raw = JSON.parse(content) as Partial<Design>;
    if (!Array.isArray(raw.frames)) return EMPTY;
    return { note: raw.note ?? null, sections: Array.isArray(raw.sections) ? raw.sections : [], frames: raw.frames.map((f) => ({ ...f, section: f.section ?? null })) };
  } catch {
    return EMPTY;
  }
}

/** The page a frame's content makes: an SVG fills it, an HTML frame is its own page. */
export function framePage(kind: DesignFrame["kind"], content: string): string {
  if (kind === "html") return content;
  return `<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}svg{display:block;width:100%;height:100%}</style>${content}`;
}

/** The board's sections in the order shown, each with its frames: the untitled one first, when it has frames. */
export function sectionsOf(design: Design): { name: string | null; note: string | null; frames: DesignFrame[] }[] {
  const names = design.sections.map((s) => s.name);
  for (const f of design.frames) if (f.section && !names.includes(f.section)) names.push(f.section);
  const out: { name: string | null; note: string | null; frames: DesignFrame[] }[] = [];
  const loose = design.frames.filter((f) => !f.section);
  if (loose.length > 0) out.push({ name: null, note: null, frames: loose });
  for (const name of names) {
    const frames = design.frames.filter((f) => f.section === name);
    out.push({ name, note: design.sections.find((s) => s.name === name)?.note ?? null, frames });
  }
  return out;
}

/** The frames grouped by family (a root and its variants), the chosen one first in each. */
export function families(design: Design): DesignFrame[][] {
  const byId = new Map(design.frames.map((f) => [f.id, f]));
  const rootOf = (f: DesignFrame) => {
    const seen = new Set<string>();
    let at = f;
    while (at.parent && byId.has(at.parent) && !seen.has(at.id)) {
      seen.add(at.id);
      at = byId.get(at.parent)!;
    }
    return at.id;
  };
  const groups = new Map<string, DesignFrame[]>();
  for (const f of design.frames) {
    const root = rootOf(f);
    groups.set(root, [...(groups.get(root) ?? []), f]);
  }
  return [...groups.values()].map((g) => [...g.filter((f) => f.chosen), ...g.filter((f) => !f.chosen)]);
}

const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** An SVG as a file someone can open: with its namespace, and its size when it only has a viewBox. */
function svgFile(frame: Pick<DesignFrame, "width" | "height">, content: string): string {
  let svg = content.trim();
  if (!/xmlns=/.test(svg.slice(0, 400))) svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/<svg\b[^>]*\swidth=/i.test(svg)) svg = svg.replace(/<svg\b/i, `<svg width="${frame.width}" height="${frame.height}"`);
  return svg;
}

export function downloadSvg(frame: Pick<DesignFrame, "id" | "width" | "height">, content: string): void {
  save(new Blob([svgFile(frame, content)], { type: "image/svg+xml" }), `${frame.id}.svg`);
}

export function downloadHtml(frame: Pick<DesignFrame, "id">, content: string): void {
  save(new Blob([content], { type: "text/html" }), `${frame.id}.html`);
}

/**
 * The SVG drawn to a PNG at `scale` times its size. As an image, an SVG runs no script and loads nothing, so drawing
 * the agent's SVG here is safe, and leaves the canvas readable.
 */
export async function downloadPng(frame: Pick<DesignFrame, "id" | "width" | "height">, content: string, scale = 2): Promise<void> {
  const url = URL.createObjectURL(new Blob([svgFile(frame, content)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("the SVG could not be drawn"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(frame.width * scale);
    canvas.height = Math.round(frame.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("the PNG could not be made");
    save(png, `${frame.id}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
