/**
 * An SVG frame drawn in slate's own page, so its shapes can be selected and edited. The SVG is written by an agent, so
 * the copy put in the page is cleaned by an allowlist: only drawing elements and their attributes, no script, no
 * event handler, no foreignObject, no link out and nothing fetched (a reference may only point inside the SVG, an
 * image only be a data: URI). It goes into a shadow root, so its own styles stay inside it.
 *
 * Shapes are addressed by their position: the indices of element children from the root `<svg>`, `0/2/1`. Edits are
 * made on the original (not the cleaned copy) and written back as the frame's new content.
 */

const ELEMENTS = new Set([
  "svg", "g", "defs", "symbol", "use", "title", "desc", "metadata",
  "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "text", "tspan", "textpath",
  "lineargradient", "radialgradient", "stop", "pattern", "clippath", "mask", "marker", "image",
  "filter", "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite", "feconvolvematrix", "fediffuselighting",
  "fedisplacementmap", "fedistantlight", "fedropshadow", "feflood", "fefunca", "fefuncb", "fefuncg", "fefuncr",
  "fegaussianblur", "feimage", "femerge", "femergenode", "femorphology", "feoffset", "fepointlight",
  "fespecularlighting", "fespotlight", "fetile", "feturbulence", "style",
]);
/** The shapes a person would want to pick and change; containers are listed too, as groups. */
export const SHAPES = new Set(["g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "text", "use", "image", "svg"]);

const HREF = /^(?:xlink:)?href$/i;
/** A url() that points outside the SVG: anything but `url(#id)`. */
const OUTSIDE_URL = /url\(\s*(?!['"]?#)/i;

/** An @import of a Google Fonts stylesheet, the one thing from outside a drawing's style may load (when allowed). */
const FONT_IMPORT = /@import\s+(?:url\(\s*)?(['"]?)https:\/\/fonts\.googleapis\.com\/[^'"()\s;]*\1\s*\)?\s*;?/gi;

/**
 * The Google Fonts stylesheets a drawing's styles import. A browser ignores the fonts a shadow root declares, so the
 * editor loads these in the page itself for the drawing to use them.
 */
export function fontImports(content: string): string[] {
  const doc = parseSvg(content);
  if (!doc) return [];
  const out = new Set<string>();
  for (const style of doc.querySelectorAll("style")) {
    const css = style.textContent ?? "";
    if (cleanCss(css, true) === null) continue;
    for (const m of css.matchAll(/https:\/\/fonts\.googleapis\.com\/[^'"()\s;]*/g)) out.add(m[0]);
  }
  return [...out];
}

function cleanCss(css: string, fonts: boolean): string | null {
  const rest = fonts ? css.replace(FONT_IMPORT, "") : css;
  if (OUTSIDE_URL.test(rest) || /@import|expression\s*\(|javascript:/i.test(rest)) return null;
  return css;
}

/** Strips what is not allowed, in place; `stamp` marks each element of the original's structure with its path first. */
function clean(el: Element, path: string, stamp: boolean, fonts = false): boolean {
  const name = el.localName.toLowerCase();
  if (!ELEMENTS.has(name)) return false;
  if (stamp) el.setAttribute("data-k", path);
  for (const attr of [...el.attributes]) {
    const n = attr.name.toLowerCase();
    const v = attr.value;
    const bad =
      n.startsWith("on") ||
      /javascript:|data:text\/html/i.test(v) ||
      (HREF.test(n) && !(v.startsWith("#") || (name === "image" && /^data:image\/(png|jpe?g|gif|webp);/i.test(v)))) ||
      (n === "style" && cleanCss(v, false) === null) ||
      (OUTSIDE_URL.test(v) && n !== "style");
    if (bad) el.removeAttribute(attr.name);
  }
  if (name === "style") {
    const css = cleanCss(el.textContent ?? "", fonts);
    if (css === null) return false;
  }
  const kids = [...el.children];
  kids.forEach((kid, i) => {
    if (!clean(kid, `${path}/${i}`, stamp, fonts)) kid.remove();
  });
  return true;
}

/** The SVG in a frame's content, parsed; null when it is not one. */
export function parseSvg(content: string): Document | null {
  const doc = new DOMParser().parseFromString(content, "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") return null;
  return doc;
}

/**
 * A clean copy of the SVG for the page, each element marked with its path (`data-k`); null when it is not an SVG. With
 * `fonts` (the project allows CDNs), a `<style>` may @import a Google Fonts stylesheet.
 */
export function safeCopy(content: string, fonts = false): SVGSVGElement | null {
  const doc = parseSvg(content);
  if (!doc) return null;
  const root = doc.documentElement;
  if (!clean(root, "", true, fonts)) return null;
  return document.importNode(root, true) as unknown as SVGSVGElement;
}

/** The element at a path in a document's SVG. */
export function at(doc: Document, path: string): Element | null {
  let el: Element | null = doc.documentElement;
  for (const part of path.split("/").filter(Boolean)) el = el?.children[Number(part)] ?? null;
  return el;
}

/** What a shape is called in the layers list: its id or label, else its kind (and its text for text). */
export function shapeName(el: Element): string {
  const label = el.getAttribute("data-name") || el.getAttribute("id") || el.getAttribute("aria-label") || el.getAttribute("inkscape:label");
  if (label) return label;
  const kind = el.localName;
  if (kind === "text" || kind === "tspan") return `text “${(el.textContent ?? "").trim().slice(0, 24)}”`;
  return kind;
}

export interface Layer {
  path: string;
  name: string;
  kind: string;
  depth: number;
  /** Hidden (`display="none"`): not drawn, nor exported. */
  hidden: boolean;
}

/**
 * The shapes of an SVG as a flat list with their depth, front first, as design tools list layers: of two siblings, the
 * one drawn later (in front) comes first. The root itself is left out.
 */
export function layers(doc: Document): Layer[] {
  const out: Layer[] = [];
  const walk = (el: Element, path: string, depth: number) => {
    const kids = [...el.children].map((kid, i) => ({ kid, i })).reverse();
    for (const { kid, i } of kids) {
      const p = `${path}/${i}`;
      const kind = kid.localName.toLowerCase();
      if (!SHAPES.has(kind)) continue;
      out.push({ path: p, name: shapeName(kid), kind, depth, hidden: isHidden(kid) });
      if (kind === "g" || kind === "svg" || kind === "text") walk(kid, p, depth + 1);
    }
  };
  walk(doc.documentElement, "", 0);
  return out;
}

export const isHidden = (el: Element) => el.getAttribute("display") === "none" || /(?:^|;)\s*display\s*:\s*none/.test(el.getAttribute("style") ?? "");

/** Hides or shows a shape. */
export function setHidden(el: Element, hidden: boolean): void {
  el.setAttribute("style", (el.getAttribute("style") ?? "").replace(/(?:^|;)\s*display\s*:\s*none\s*;?/, ";").replace(/^;+|;+$/g, ""));
  if (!el.getAttribute("style")) el.removeAttribute("style");
  if (hidden) el.setAttribute("display", "none");
  else el.removeAttribute("display");
}

/** Names a shape for the layers list (`data-name`); an empty name takes it off. */
export function setName(el: Element, name: string): void {
  if (name.trim()) el.setAttribute("data-name", name.trim());
  else el.removeAttribute("data-name");
}

export type Arrange = "front" | "forward" | "backward" | "back";

/** The path of an element in its document. */
export function pathOf(el: Element): string {
  const parts: number[] = [];
  let at: Element | null = el;
  while (at && at.parentElement) {
    parts.unshift([...at.parentElement.children].indexOf(at));
    at = at.parentElement;
  }
  return parts.map((n) => `/${n}`).join("");
}

/**
 * Moves a shape among its siblings: to the front (drawn last), one step forward, one back, or to the back; only past
 * other shapes, so a `<defs>` or `<style>` stays where it is. Returns its new path.
 */
export function arrange(el: Element, to: Arrange): string {
  const parent = el.parentElement!;
  const shapes = [...parent.children].filter((k) => SHAPES.has(k.localName.toLowerCase()));
  const at = shapes.indexOf(el);
  const target = to === "front" ? shapes.length - 1 : to === "back" ? 0 : to === "forward" ? Math.min(shapes.length - 1, at + 1) : Math.max(0, at - 1);
  if (target !== at) {
    const other = shapes[target]!;
    if (target > at) other.after(el);
    else other.before(el);
  }
  return pathOf(el);
}

/** Moves a shape just in front of (`above`) or behind another of the same parent, as a drop in the layers list does. */
export function placeBy(el: Element, other: Element, above: boolean): string {
  if (el === other || el.parentElement !== other.parentElement) return pathOf(el);
  // Front first in the list: "above" in the list is in front, later in the document.
  if (above) other.after(el);
  else other.before(el);
  return pathOf(el);
}

/** The presentation properties the editor reads and sets. */
export type Prop = "fill" | "stroke" | "stroke-width" | "opacity" | "font-size" | "font-family" | "font-weight" | "font-style" | "letter-spacing";

/** A paint or number a shape has, from its attribute or its inline style; the style wins, as in the browser. */
export function paintOf(el: Element, prop: Prop): string | null {
  const style = /(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g;
  let found: string | null = null;
  for (const m of (el.getAttribute("style") ?? "").matchAll(style)) if (m[1] === prop) found = m[2]!.trim();
  return found ?? el.getAttribute(prop);
}

/** Sets a paint or number on a shape: in its inline style when the style already sets it, else as an attribute. */
export function setPaint(el: Element, prop: Prop, value: string): void {
  const style = el.getAttribute("style") ?? "";
  const re = new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*`);
  if (re.test(style)) el.setAttribute("style", style.replace(re, `$1${prop}:${value}`));
  else el.setAttribute(prop, value);
}

/** What a shape gets from the nearest ancestor that sets `prop` (a font, mostly); null when none does. */
export function inheritedOf(el: Element, prop: Prop): string | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const value = paintOf(at, prop);
    if (value !== null) return value;
  }
  return null;
}

export const isText = (el: Element) => ["text", "tspan", "textpath"].includes(el.localName.toLowerCase());

/** The element whose words are a text shape's one run: itself, or its only tspan or textPath; null when it has several. */
function run(el: Element): Element | null {
  if (!isText(el)) return null;
  const kids = [...el.children];
  if (kids.length === 0) return el;
  const loose = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
  if (kids.length === 1 && !loose && isText(kids[0]!)) return run(kids[0]!);
  return null;
}

/** The words of a text shape, when they are one run; null when they are split in several (edit those as text). */
export function textOf(el: Element): string | null {
  const target = run(el);
  return target ? (target.textContent ?? "") : null;
}

/** Sets the words of a text shape's one run; false when it has several. */
export function setText(el: Element, text: string): boolean {
  const target = run(el);
  if (!target) return false;
  target.textContent = text;
  return true;
}

/** Moves a shape by (dx, dy) in its parent's units, before whatever transform it has. */
export function translate(el: Element, dx: number, dy: number): void {
  const round = (n: number) => Math.round(n * 100) / 100;
  const t = el.getAttribute("transform") ?? "";
  const lead = /^\s*translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)\s*/.exec(t);
  const rest = lead ? t.slice(lead[0].length) : t;
  const x = round((lead ? Number(lead[1]) : 0) + dx);
  const y = round((lead ? Number(lead[2]) : 0) + dy);
  el.setAttribute("transform", `translate(${x} ${y})${rest ? ` ${rest.trim()}` : ""}`);
}

/** Scales a shape by `factor` about the point (cx, cy) of its parent's units. */
export function scaleAbout(el: Element, factor: number, cx: number, cy: number): void {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const t = el.getAttribute("transform") ?? "";
  const k = round(factor);
  el.setAttribute("transform", `translate(${round(cx)} ${round(cy)}) scale(${k}) translate(${round(-cx)} ${round(-cy)})${t ? ` ${t}` : ""}`);
}

/** The document written back as a frame's content. */
export function serialize(doc: Document): string {
  return new XMLSerializer().serializeToString(doc.documentElement);
}
