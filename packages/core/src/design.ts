/**
 * A design artifact's content: a board of frames. A frame is one design (a logo, a card, a page) at a size, drawn as
 * SVG or as a small HTML page, both rendered in the sandbox. Frames can descend from another (`parent`: a variant of
 * it), and keep their earlier iterations, so an agent can work on one suggestion, step back through it and branch
 * from it while the rest of the board stays as it is.
 *
 * The text is JSON with a frame per line, so two revisions of the board compare frame by frame. Agents change it
 * with ops on one frame at a time.
 */
import { z } from "zod";
import { SlateError, invalid } from "./errors.js";

export const DESIGN_FRAME_KINDS = ["svg", "html"] as const;
export type DesignFrameKind = (typeof DESIGN_FRAME_KINDS)[number];
/** Earlier iterations kept per frame; older ones are dropped. */
export const MAX_FRAME_ITERATIONS = 12;
export const MAX_DESIGN_FRAMES = 200;
const MAX_SIDE = 8000;

export interface DesignIteration {
  content: string;
  /** What changed, in a few words. */
  note: string | null;
  at: string;
}

export interface DesignFrame {
  /** Stable, readable: made from the name when the frame is made (`roasters-seal`), and kept through renames. */
  id: string;
  name: string;
  kind: DesignFrameKind;
  width: number;
  height: number;
  content: string;
  /** The frame this one is a variant of. */
  parent: string | null;
  /** The one kept among its siblings (a root frame and its variants). */
  chosen: boolean;
  /** Earlier contents, oldest first, each with what made it; the current content is not among them. */
  iterations: DesignIteration[];
  /** What made the current content, in a few words ("Changed the fill of coal"); null for the first. */
  change: string | null;
  /** One line on the idea, shown under the frame. */
  note: string | null;
  /** The section of the board it is shown in ("Round 2: B and F, refined"); null for the board's first, untitled one. */
  section: string | null;
}

/** A titled part of the board, with a line or two on it. */
export interface DesignSection {
  name: string;
  note: string | null;
}

export interface Design {
  /** A few words on the whole board, under its title. */
  note: string | null;
  /** The sections in the order they are shown, with their notes; a frame's section that is not listed follows them. */
  sections: DesignSection[];
  frames: DesignFrame[];
}

const side = z.int().min(16).max(MAX_SIDE);
const frameName = z.string().trim().min(1).max(120);
const frameRef = z.string().trim().min(1).describe("A frame's id (roasters-seal) or its name.");
const frameInput = z.object({
  id: z.string().optional(),
  name: frameName,
  kind: z.enum(DESIGN_FRAME_KINDS).optional(),
  width: side.optional(),
  height: side.optional(),
  content: z.string(),
  parent: z.string().nullable().optional(),
  chosen: z.boolean().optional(),
  note: z.string().max(500).nullable().optional(),
  change: z.string().max(500).nullable().optional(),
  section: z.string().trim().min(1).max(120).nullable().optional(),
  iterations: z.array(z.object({ content: z.string(), note: z.string().nullable().optional(), at: z.string() })).optional(),
});
const sectionInput = z.union([z.string().trim().min(1).max(120), z.object({ name: z.string().trim().min(1).max(120), note: z.string().max(1000).nullable().optional() })]);
const designSchema = z.object({
  note: z.string().max(2000).nullable().optional(),
  sections: z.array(sectionInput).max(100).optional(),
  frames: z.array(frameInput).max(MAX_DESIGN_FRAMES),
});

/** One change to a design board, to one frame. */
export const designOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add_frame"),
    name: frameName,
    content: z.string(),
    kind: z.enum(DESIGN_FRAME_KINDS).optional(),
    width: side.optional(),
    height: side.optional(),
    parent: frameRef.optional().describe("Make it a variant of this frame."),
    section: z.string().trim().min(1).max(120).optional().describe("The section to show it in; a variant goes in its parent's unless told otherwise."),
    note: z.string().max(500).optional(),
  }),
  z.object({
    op: z.literal("update_frame"),
    frame: frameRef,
    content: z.string().optional().describe("The frame's new content; the old one is kept as an iteration."),
    change: z.string().max(500).optional().describe("What this change does, in a few words; shown on the iteration and in the revision."),
    name: frameName.optional(),
    width: side.optional(),
    height: side.optional(),
    note: z.string().max(500).optional().describe("The frame's idea, in one line (replaces it)."),
    section: z.string().trim().min(1).max(120).nullable().optional().describe("Move it to this section (null: the first, untitled one)."),
    quiet: z.boolean().optional().describe("A view change (hiding or showing a shape): the content is replaced without keeping an iteration."),
  }),
  z.object({ op: z.literal("duplicate_frame"), frame: frameRef, name: frameName.optional(), iteration: z.int().min(1).optional().describe("Branch from this earlier iteration (1 is the oldest) rather than the current content.") }),
  z.object({ op: z.literal("remove_frame"), frame: frameRef }),
  z.object({ op: z.literal("choose_frame"), frame: frameRef, chosen: z.boolean().optional() }),
  z.object({ op: z.literal("restore_iteration"), frame: frameRef, iteration: z.int().min(1).describe("1 is the oldest kept.") }),
  z.object({
    op: z.literal("set_section"),
    name: z.string().trim().min(1).max(120).describe("The section: made at the end if it is not there."),
    note: z.string().max(1000).nullable().optional().describe("A line or two shown under its title."),
    rename: z.string().trim().min(1).max(120).optional().describe("Its new name; its frames follow."),
    at: z.int().min(1).optional().describe("Its place among the sections, from 1."),
  }),
  z.object({ op: z.literal("describe_board"), note: z.string().max(2000).nullable().describe("A few words on the whole board, under its title.") }),
]);
export type DesignOp = z.output<typeof designOpSchema>;

/** A slug for a frame's name, unique on the board. */
function slugFor(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "frame";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** The kind a frame's content is when it does not say: SVG when it is an `<svg>` element. */
const kindOf = (content: string): DesignFrameKind => (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(content) ? "svg" : "html");

/** The size an SVG says it is, from its width and height or its viewBox. */
function svgSize(content: string): { width: number; height: number } | null {
  const tag = /<svg\b[^>]*>/i.exec(content)?.[0];
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, "i").exec(tag)?.[1];
  const w = Number(attr("width"));
  const h = Number(attr("height"));
  if (w > 0 && h > 0) return { width: Math.round(w), height: Math.round(h) };
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag);
  return box ? { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) } : null;
}

/** Names and notes are plain text; an agent that wrote HTML entities in them (`Pulse &amp; iron`) meant the characters. */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: "\u00a0" };
export const plain = (text: string) => text.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name: string) => ENTITIES[name]!);

const clampSide = (n: number) => Math.min(MAX_SIDE, Math.max(16, Math.round(n)));

function made(input: z.output<typeof frameInput>, taken: Set<string>): DesignFrame {
  const kind = input.kind ?? kindOf(input.content);
  const size = kind === "svg" ? svgSize(input.content) : null;
  return {
    id: input.id && /^[a-z0-9][a-z0-9-]{0,63}$/.test(input.id) && !taken.has(input.id) ? (taken.add(input.id), input.id) : slugFor(input.name, taken),
    name: plain(input.name),
    kind,
    width: input.width ?? clampSide(size?.width ?? (kind === "svg" ? 512 : 1200)),
    height: input.height ?? clampSide(size?.height ?? (kind === "svg" ? 512 : 800)),
    content: input.content,
    parent: input.parent ?? null,
    chosen: input.chosen ?? false,
    iterations: (input.iterations ?? []).slice(-MAX_FRAME_ITERATIONS).map((i) => ({ content: i.content, note: i.note ?? null, at: i.at })),
    note: input.note == null ? null : plain(input.note),
    change: input.change ?? null,
    section: input.section ?? null,
  };
}

/** The board in a piece of JSON text; fails with invalid_argument and says what is wrong. */
export function parseDesign(content: string): Design {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    throw invalid(`a design's content is JSON: {"frames": [{"name": "Logo", "content": "<svg ...>...</svg>"}]}. ${err instanceof Error ? err.message : ""}`.trim());
  }
  const parsed = designSchema.safeParse(Array.isArray(raw) ? { frames: raw } : raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw invalid(`design: ${issue.path.join(".") || "content"}: ${issue.message}. Expected {"frames": [{name, content, kind?: svg|html, width?, height?, parent?, note?}]}`);
  }
  const taken = new Set<string>();
  const frames = parsed.data.frames.map((f) => made(f, taken));
  // A parent named by name or id; one that is not on the board is dropped.
  const byRef = new Map<string, string>();
  for (const f of frames) {
    byRef.set(f.id, f.id);
    byRef.set(f.name.toLowerCase(), f.id);
  }
  for (const f of frames) f.parent = f.parent ? (byRef.get(f.parent) ?? byRef.get(f.parent.toLowerCase()) ?? null) : null;
  for (const f of frames) if (f.parent === f.id) f.parent = null;
  const sections: DesignSection[] = [];
  for (const s of parsed.data.sections ?? []) {
    const section = typeof s === "string" ? { name: s, note: null } : { name: s.name, note: s.note ?? null };
    if (!sections.some((x) => x.name === section.name)) sections.push(section);
  }
  return { note: parsed.data.note ?? null, sections, frames };
}

/** The board's sections in the order shown, each with its frames: the untitled one first, when it has frames. */
export function sectionsOf(design: Design): { name: string | null; note: string | null; frames: DesignFrame[] }[] {
  const names = [...design.sections.map((s) => s.name)];
  for (const f of design.frames) if (f.section && !names.includes(f.section)) names.push(f.section);
  const out: { name: string | null; note: string | null; frames: DesignFrame[] }[] = [];
  const loose = design.frames.filter((f) => !f.section);
  if (loose.length > 0 || names.length === 0) out.push({ name: null, note: null, frames: loose });
  for (const name of names) out.push({ name, note: design.sections.find((s) => s.name === name)?.note ?? null, frames: design.frames.filter((f) => f.section === name) });
  return out;
}

/** The canonical text: a frame per line. */
export function serializeDesign(design: Design): string {
  const lines = design.frames.map((f) => `    ${JSON.stringify(f)}`).join(",\n");
  const sections = design.sections.map((s) => `    ${JSON.stringify(s)}`).join(",\n");
  const head = [
    ...(design.note !== null ? [`  "note": ${JSON.stringify(design.note)},`] : []),
    ...(design.sections.length > 0 ? [`  "sections": [\n${sections}\n  ],`] : []),
  ];
  return `{\n${head.map((l) => `${l}\n`).join("")}  "frames": [${lines ? `\n${lines}\n  ` : ""}]\n}\n`;
}

/** The frames of the same family as `frame`: its root and the root's variants, at any depth. */
export function familyOf(design: Design, frame: DesignFrame): DesignFrame[] {
  const parentOf = new Map(design.frames.map((f) => [f.id, f.parent]));
  const root = (id: string): string => {
    const seen = new Set<string>();
    let at = id;
    while (parentOf.get(at) && !seen.has(at)) {
      seen.add(at);
      at = parentOf.get(at)!;
    }
    return at;
  };
  const mine = root(frame.id);
  return design.frames.filter((f) => root(f.id) === mine);
}

/** What the ops did, in a few words, for the revision's note: "Updated frame roasters-seal". */
export function describeDesignOps(ops: DesignOp[]): string {
  const verb: Record<DesignOp["op"], string> = {
    add_frame: "Added",
    update_frame: "Updated",
    duplicate_frame: "Branched",
    remove_frame: "Removed",
    choose_frame: "Chose",
    restore_iteration: "Restored an iteration of",
    set_section: "Set",
    describe_board: "Described",
  };
  const what = (op: DesignOp) =>
    op.op === "add_frame" ? `frame ${op.name}` : op.op === "set_section" ? `section ${op.name}` : op.op === "describe_board" ? "the board" : `frame ${op.frame}`;
  const parts = ops.map((op) => `${verb[op.op]} ${what(op)}${op.op === "update_frame" && op.change ? `: ${op.change}` : ""}`);
  const text = parts.length > 3 ? `${parts.slice(0, 3).join(", ")} and ${parts.length - 3} more` : parts.join(", ");
  return text.slice(0, 500);
}

/** The board with each op applied in order; one that cannot be applied fails, names itself, and nothing is kept. */
export function applyDesignOps(design: Design, ops: DesignOp[], now: string): Design {
  const out: Design = { note: design.note, sections: design.sections.map((s) => ({ ...s })), frames: design.frames.map((f) => ({ ...f, iterations: [...f.iterations] })) };
  const taken = () => new Set(out.frames.map((f) => f.id));
  ops.forEach((op, i) => {
    const where = `op ${i + 1} (${op.op})`;
    const find = (ref: string) => {
      const frame = out.frames.find((f) => f.id === ref) ?? out.frames.find((f) => f.name.toLowerCase() === ref.trim().toLowerCase());
      if (!frame) throw invalid(`${where}: the board has no frame '${ref}'; its frames are ${out.frames.map((f) => `'${f.id}'`).join(", ") || "none yet"}`, { op: i });
      return frame;
    };
    /** The current content becomes the newest iteration, with what made it. */
    const keep = (frame: DesignFrame) => {
      frame.iterations.push({ content: frame.content, note: frame.change, at: now });
      if (frame.iterations.length > MAX_FRAME_ITERATIONS) frame.iterations.splice(0, frame.iterations.length - MAX_FRAME_ITERATIONS);
    };
    try {
      switch (op.op) {
        case "add_frame": {
          if (out.frames.length >= MAX_DESIGN_FRAMES) throw invalid(`a design has at most ${MAX_DESIGN_FRAMES} frames`);
          const parent = op.parent ? find(op.parent) : null;
          const frame = made(
            { name: op.name, content: op.content, kind: op.kind, width: op.width ?? parent?.width, height: op.height ?? parent?.height, parent: parent?.id ?? null, note: op.note ?? null, section: op.section ?? parent?.section ?? null },
            taken(),
          );
          if (frame.section && !out.sections.some((s) => s.name === frame.section)) out.sections.push({ name: frame.section, note: null });
          // A variant sits after its family; a new frame at the end.
          if (parent) {
            const family = familyOf(out, parent);
            const last = out.frames.indexOf(family.at(-1)!);
            out.frames.splice(last + 1, 0, frame);
          } else out.frames.push(frame);
          break;
        }
        case "update_frame": {
          const frame = find(op.frame);
          if (op.content !== undefined && op.content !== frame.content && op.quiet) {
            frame.content = op.content;
            frame.kind = kindOf(op.content);
          } else if (op.content !== undefined && op.content !== frame.content) {
            keep(frame);
            frame.content = op.content;
            frame.kind = kindOf(op.content);
            frame.change = op.change ?? null;
          }
          if (op.name !== undefined) frame.name = plain(op.name);
          if (op.width !== undefined) frame.width = op.width;
          if (op.height !== undefined) frame.height = op.height;
          if (op.note !== undefined) frame.note = plain(op.note);
          if (op.section !== undefined) {
            frame.section = op.section;
            if (op.section && !out.sections.some((s) => s.name === op.section)) out.sections.push({ name: op.section, note: null });
          }
          break;
        }
        case "duplicate_frame": {
          const source = find(op.frame);
          const content = op.iteration === undefined ? source.content : source.iterations[op.iteration - 1]?.content;
          if (content === undefined) throw invalid(`frame '${source.id}' has ${source.iterations.length} earlier iterations; there is no iteration ${op.iteration}`);
          const frame = made({ name: op.name ?? `${source.name} variant`, content, kind: source.kind, width: source.width, height: source.height, parent: source.id, note: null, section: source.section }, taken());
          const family = familyOf(out, source);
          out.frames.splice(out.frames.indexOf(family.at(-1)!) + 1, 0, frame);
          break;
        }
        case "remove_frame": {
          const frame = find(op.frame);
          // Its variants stay, as variants of its parent (or as roots).
          for (const f of out.frames) if (f.parent === frame.id) f.parent = frame.parent;
          out.frames.splice(out.frames.indexOf(frame), 1);
          break;
        }
        case "choose_frame": {
          const frame = find(op.frame);
          const chosen = op.chosen ?? true;
          if (chosen) for (const f of familyOf(out, frame)) f.chosen = false;
          frame.chosen = chosen;
          break;
        }
        case "set_section": {
          let section = out.sections.find((s) => s.name === op.name);
          if (!section) {
            section = { name: op.name, note: null };
            out.sections.push(section);
          }
          if (op.note !== undefined) section.note = op.note;
          if (op.rename && op.rename !== op.name) {
            if (out.sections.some((s) => s.name === op.rename)) throw invalid(`there is already a section '${op.rename}'`);
            for (const f of out.frames) if (f.section === op.name) f.section = op.rename;
            section.name = op.rename;
          }
          if (op.at !== undefined) {
            out.sections.splice(out.sections.indexOf(section), 1);
            out.sections.splice(Math.min(op.at - 1, out.sections.length), 0, section);
          }
          break;
        }
        case "describe_board":
          out.note = op.note;
          break;
        case "restore_iteration": {
          const frame = find(op.frame);
          const old = frame.iterations[op.iteration - 1];
          if (!old) throw invalid(`frame '${frame.id}' has ${frame.iterations.length} earlier iterations; there is no iteration ${op.iteration}`);
          frame.iterations.splice(op.iteration - 1, 1);
          keep(frame);
          frame.content = old.content;
          frame.kind = kindOf(old.content);
          frame.change = old.note;
          break;
        }
      }
    } catch (err) {
      if (err instanceof SlateError && !err.message.startsWith(where)) throw invalid(`${where}: ${err.message}`, { op: i });
      throw err;
    }
  });
  return out;
}
