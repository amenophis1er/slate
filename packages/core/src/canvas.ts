/**
 * A canvas artifact's content: an Excalidraw scene, kept as JSON text. `elements` are Excalidraw's, or its shorter
 * "skeleton" form an agent can write by hand (`{"type": "rectangle", "x": 0, "y": 0, "label": {"text": "API"}}`), which
 * the page completes when it draws. slate checks the shape and writes one canonical form, an element per line, so two
 * revisions compare element by element; what an element means is Excalidraw's business.
 */
import { invalid } from "./errors.js";

export interface Canvas {
  elements: Record<string, unknown>[];
  /** The scene's settings worth keeping, such as `viewBackgroundColor`. */
  appState: Record<string, unknown>;
  /** Images placed on the canvas, by file id, as Excalidraw keeps them (data URLs). */
  files: Record<string, unknown>;
}

export const MAX_CANVAS_ELEMENTS = 5000;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const HINT = 'Expected {"elements": [{"type": "rectangle", "x": 0, "y": 0, "width": 160, "height": 60, "label": {"text": "API"}}]}';

/** The scene in a piece of JSON text; fails with invalid_argument and says what is wrong. */
export function parseCanvas(content: string): Canvas {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    throw invalid(`a canvas's content is JSON. ${HINT}. ${err instanceof Error ? err.message : ""}`.trim());
  }
  // A bare list of elements is taken as the scene.
  const scene = Array.isArray(raw) ? { elements: raw } : raw;
  if (!isObject(scene) || !Array.isArray(scene.elements)) throw invalid(`canvas: elements is required, a list. ${HINT}`);
  if (scene.elements.length > MAX_CANVAS_ELEMENTS) throw invalid(`a canvas has at most ${MAX_CANVAS_ELEMENTS} elements; this has ${scene.elements.length}`);
  const ids = new Set<string>();
  scene.elements.forEach((element, i) => {
    if (!isObject(element) || typeof element.type !== "string" || element.type === "") throw invalid(`canvas: element ${i + 1} needs a type (rectangle, ellipse, diamond, arrow, line, text, ...). ${HINT}`);
    if (element.id === undefined) return;
    if (typeof element.id !== "string" || element.id === "") throw invalid(`canvas: element ${i + 1} has an id that is not text`);
    if (ids.has(element.id)) throw invalid(`canvas: two elements have the id '${element.id}'`);
    ids.add(element.id);
  });
  if (scene.appState !== undefined && !isObject(scene.appState)) throw invalid("canvas: appState is an object");
  if (scene.files !== undefined && !isObject(scene.files)) throw invalid("canvas: files is an object");
  return { elements: scene.elements as Record<string, unknown>[], appState: (scene.appState as Record<string, unknown>) ?? {}, files: (scene.files as Record<string, unknown>) ?? {} };
}

/** The canonical text: an Excalidraw file with an element per line. */
export function serializeCanvas(canvas: Canvas): string {
  const elements = canvas.elements.map((e) => `    ${JSON.stringify(e)}`).join(",\n");
  const files = Object.entries(canvas.files).map(([id, file]) => `    ${JSON.stringify(id)}: ${JSON.stringify(file)}`).join(",\n");
  return [
    "{",
    '  "type": "excalidraw",',
    '  "version": 2,',
    `  "elements": [${elements ? `\n${elements}\n  ` : ""}],`,
    `  "appState": ${JSON.stringify(canvas.appState)},`,
    `  "files": {${files ? `\n${files}\n  ` : ""}}`,
    "}",
    "",
  ].join("\n");
}
