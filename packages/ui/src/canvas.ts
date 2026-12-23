/** A canvas artifact's scene as its content holds it: elements in Excalidraw's full form or its short one. */
export interface StoredScene {
  elements: Record<string, unknown>[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

const EMPTY: StoredScene = { elements: [], appState: {}, files: {} };
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The scene in an artifact's content, which the server keeps in one form; an unreadable one shows as empty. */
export function readScene(content: string): StoredScene {
  try {
    const raw = JSON.parse(content) as unknown;
    if (!isObject(raw) || !Array.isArray(raw.elements)) return EMPTY;
    return { elements: raw.elements.filter(isObject), appState: isObject(raw.appState) ? raw.appState : {}, files: isObject(raw.files) ? raw.files : {} };
  } catch {
    return EMPTY;
  }
}

/** A scene's content in one wording, to tell whether two are the same: the server words it its own way. */
export const wording = (content: string) => JSON.stringify(readScene(content));

/**
 * Whether the elements are in the short form an agent writes, which the canvas has to complete before drawing: one
 * that lacks what every drawn element has (a version and a seed) makes the whole list short.
 */
export function isSkeleton(elements: Record<string, unknown>[]): boolean {
  return elements.some((e) => typeof e.version !== "number" || typeof e.seed !== "number");
}

type Box = { x: number; y: number; width: number; height: number; type: string };
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const idOf = (end: unknown) => (isObject(end) && typeof end.id === "string" ? end.id : null);
/** Room left between an arrow's tip and the shape it points at. */
const GAP = 6;

/** Where the line from a shape's centre towards (`dx`, `dy`) leaves it, as a fraction of that line. */
function exit(box: Box, dx: number, dy: number): number {
  const w = box.width / 2 + GAP;
  const h = box.height / 2 + GAP;
  if (box.type === "ellipse") return 1 / Math.hypot(dx / w, dy / h);
  if (box.type === "diamond") return 1 / (Math.abs(dx) / w + Math.abs(dy) / h);
  return Math.min(dx === 0 ? Infinity : w / Math.abs(dx), dy === 0 ? Infinity : h / Math.abs(dy));
}

/**
 * An agent's arrow that only names the two shapes it joins (`start: {id}`, `end: {id}`) is given its line: from the
 * edge of one to the edge of the other, along their centres. Excalidraw binds such an arrow to its shapes but leaves
 * it where it was written. Arrows that say where they go (`points`), or whose shapes have no box, are left alone.
 */
export function connectArrows(elements: Record<string, unknown>[]): Record<string, unknown>[] {
  const boxes = new Map<string, Box>();
  for (const e of elements) {
    if (typeof e.id === "string" && num(e.x) && num(e.y) && num(e.width) && num(e.height)) boxes.set(e.id, { x: e.x, y: e.y, width: e.width, height: e.height, type: String(e.type) });
  }
  return elements.map((e) => {
    if (e.type !== "arrow" || e.points !== undefined) return e;
    const from = boxes.get(idOf(e.start) ?? "");
    const to = boxes.get(idOf(e.end) ?? "");
    if (!from || !to) return e;
    const a = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
    const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (dx === 0 && dy === 0) return e;
    const leave = Math.min(exit(from, dx, dy), 0.5);
    const arrive = Math.min(exit(to, dx, dy), 0.5);
    const x = a.x + dx * leave;
    const y = a.y + dy * leave;
    const round = (n: number) => Math.round(n * 10) / 10;
    return { ...e, x: round(x), y: round(y), points: [[0, 0], [round(b.x - dx * arrive - x), round(b.y - dy * arrive - y)]] };
  });
}

/** The text saved for a scene: its live elements, the background, and only the images still on it. */
export function writeScene(elements: readonly Record<string, unknown>[], background: unknown, files: Record<string, unknown>): string {
  const live = elements.filter((e) => e.isDeleted !== true);
  const used = new Set(live.map((e) => e.fileId).filter((id): id is string => typeof id === "string"));
  return JSON.stringify({
    elements: live,
    appState: typeof background === "string" ? { viewBackgroundColor: background } : {},
    files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))),
  });
}
