import type { Design, DesignFrame, DesignOp } from "./api";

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

/** The board with other content in some of its frames, and others chosen, by their ids. */
export function withFrames(design: Design, contents: Record<string, string>, chosen: Record<string, boolean> = {}): Design {
  if (Object.keys(contents).length + Object.keys(chosen).length === 0) return design;
  return { ...design, frames: design.frames.map((f) => ({ ...f, content: contents[f.id] ?? f.content, chosen: chosen[f.id] ?? f.chosen })) };
}

/** The content each frame is given by `ops`, by frame: written, or an earlier iteration kept. */
export function framesWritten(design: Design, ops: DesignOp[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const op of ops) {
    const content = op.op === "update_frame" ? op.content : op.op === "restore_iteration" ? design.frames.find((f) => f.id === op.frame)?.iterations[op.iteration - 1]?.content : undefined;
    if (content !== undefined) out[(op as { frame: string }).frame] = content;
  }
  return out;
}

/** `ops` without the edits of a frame that the next op on the board writes over: each holds the whole frame, and together they may be large. */
export function newestEdits(ops: DesignOp[]): DesignOp[] {
  return ops.filter((op, i) => {
    const next = ops[i + 1];
    return !(op.op === "update_frame" && next?.op === "update_frame" && next.frame === op.frame && next.content !== undefined);
  });
}

/** Which frames `ops` make chosen or not, by frame: choosing one lets go of the others of its family (its root and all variants). */
export function framesChosen(design: Design, ops: DesignOp[]): Record<string, boolean> {
  const parents = new Map(design.frames.map((f) => [f.id, f.parent]));
  const root = (id: string): string => {
    const seen = new Set<string>();
    for (let up = parents.get(id); up && !seen.has(id); up = parents.get(id)) {
      seen.add(id);
      id = up;
    }
    return id;
  };
  const out: Record<string, boolean> = {};
  for (const op of ops) {
    if (op.op !== "choose_frame") continue;
    const chosen = op.chosen ?? true;
    if (chosen) for (const f of design.frames) if (root(f.id) === root(op.frame)) out[f.id] = false;
    out[op.frame] = chosen;
  }
  return out;
}

/** Whether `now` is what the board's own `ops` make of `base`, in the frames they name; false for any it cannot tell. */
export function opsMade(now: Design, base: Design, ops: DesignOp[]): boolean {
  const told = ops.every((op) => ["duplicate_frame", "choose_frame", "restore_iteration"].includes(op.op) || (op.op === "update_frame" && op.content !== undefined));
  const frame = (id: string) => now.frames.find((f) => f.id === id);
  const branches = ops.flatMap((op) => (op.op === "duplicate_frame" ? [op.frame] : []));
  const variants = (design: Design, of: string) => design.frames.filter((f) => f.parent === of).length;
  return (
    told &&
    Object.entries(framesWritten(base, ops)).every(([id, content]) => frame(id)?.content === content) &&
    Object.entries(framesChosen(base, ops)).every(([id, chosen]) => (frame(id)?.chosen ?? false) === chosen) &&
    branches.every((id) => variants(now, id) === variants(base, id) + branches.filter((b) => b === id).length)
  );
}

/** Whether the frames `ops` name are in `now` as they are in `base`, so that they can be made to it all the same. */
export function sameFrames(now: Design, base: Design, ops: DesignOp[]): boolean {
  const as = (design: Design, id: string) => design.frames.find((f) => f.id === id)?.content;
  return ops.every((op) => "frame" in op && as(now, op.frame) !== undefined && as(now, op.frame) === as(base, op.frame));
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

export const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** An SVG as a file someone can open: with its namespace, and its size when it only has a viewBox. */
export function svgFile(frame: Pick<DesignFrame, "width" | "height">, content: string): string {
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
/**
 * A PNG of the frame at twice its size. An image draws without the network, so a frame's web fonts are first inlined
 * by the server (`fonts`), when the project allows them; without it, or offline, the fallback font draws it.
 */
export async function downloadPng(frame: Pick<DesignFrame, "id" | "width" | "height">, content: string, fonts?: (svg: string) => Promise<string>, scale = 2): Promise<void> {
  let svg = svgFile(frame, content);
  if (fonts && svg.includes("fonts.googleapis.com")) svg = await fonts(svg).catch(() => svg);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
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

/** What happened to one frame between two revisions of a board. */
export interface FrameChange {
  id: string;
  name: string;
  what: "added" | "removed" | "redrawn" | "edited";
  before: DesignFrame | null;
  after: DesignFrame | null;
  /** Lines on what else changed: name, idea, section, size, chosen. */
  details: string[];
}

/** The difference between two revisions of a board: lines on the board itself, and each frame that changed, in board order. */
export function compareDesigns(before: Design, after: Design): { board: string[]; frames: FrameChange[] } {
  const board: string[] = [];
  if (before.note !== after.note) board.push(after.note ? (before.note ? "Board note rewritten" : "Board note added") : "Board note removed");
  const names = (d: Design) => d.sections.map((s) => s.name);
  for (const s of after.sections) {
    const old = before.sections.find((x) => x.name === s.name);
    if (!old) board.push(`Section “${s.name}” added`);
    else if (old.note !== s.note) board.push(`Section “${s.name}”: note ${s.note ? (old.note ? "rewritten" : "added") : "removed"}`);
  }
  for (const s of before.sections) if (!names(after).includes(s.name)) board.push(`Section “${s.name}” removed or renamed`);
  const common = names(before).filter((n) => names(after).includes(n));
  const order = names(after).filter((n) => common.includes(n));
  if (common.join("\n") !== order.join("\n")) board.push("Sections reordered");

  const frames: FrameChange[] = [];
  const old = new Map(before.frames.map((f) => [f.id, f]));
  for (const f of after.frames) {
    const was = old.get(f.id);
    if (!was) {
      frames.push({ id: f.id, name: f.name, what: "added", before: null, after: f, details: [] });
      continue;
    }
    const details: string[] = [];
    if (was.name !== f.name) details.push(`Renamed from “${was.name}”`);
    if (was.note !== f.note) details.push(f.note ? `Idea: ${f.note}` : "Idea removed");
    if (was.section !== f.section) details.push(f.section ? `Moved to “${f.section}”` : "Moved out of its section");
    if (was.width !== f.width || was.height !== f.height) details.push(`Resized from ${was.width} × ${was.height} to ${f.width} × ${f.height}`);
    if (was.chosen !== f.chosen) details.push(f.chosen ? "Chosen" : "No longer chosen");
    const redrawn = was.content !== f.content;
    if (redrawn || details.length > 0) frames.push({ id: f.id, name: f.name, what: redrawn ? "redrawn" : "edited", before: was, after: f, details });
  }
  for (const f of before.frames) if (!after.frames.some((x) => x.id === f.id)) frames.push({ id: f.id, name: f.name, what: "removed", before: f, after: null, details: [] });
  return { board, frames };
}
