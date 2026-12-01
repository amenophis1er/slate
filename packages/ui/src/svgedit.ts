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

function cleanCss(css: string): string | null {
  if (OUTSIDE_URL.test(css) || /@import|expression\s*\(|javascript:/i.test(css)) return null;
  return css;
}

/** Strips what is not allowed, in place; `stamp` marks each element of the original's structure with its path first. */
function clean(el: Element, path: string, stamp: boolean): boolean {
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
      (n === "style" && cleanCss(v) === null) ||
      (OUTSIDE_URL.test(v) && n !== "style");
    if (bad) el.removeAttribute(attr.name);
  }
  if (name === "style") {
    const css = cleanCss(el.textContent ?? "");
    if (css === null) return false;
  }
  const kids = [...el.children];
  kids.forEach((kid, i) => {
    if (!clean(kid, `${path}/${i}`, stamp)) kid.remove();
  });
  return true;
}

/** The SVG in a frame's content, parsed; null when it is not one. */
export function parseSvg(content: string): Document | null {
  const doc = new DOMParser().parseFromString(content, "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") return null;
  return doc;
}

/** A clean copy of the SVG for the page, each element marked with its path (`data-k`); null when it is not an SVG. */
export function safeCopy(content: string): SVGSVGElement | null {
  const doc = parseSvg(content);
  if (!doc) return null;
  const root = doc.documentElement;
  if (!clean(root, "", true)) return null;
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
  const label = el.getAttribute("id") || el.getAttribute("aria-label") || el.getAttribute("inkscape:label");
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
}

/** The shapes of an SVG, in drawing order, as a flat list with their depth; the root itself is left out. */
export function layers(doc: Document): Layer[] {
  const out: Layer[] = [];
  const walk = (el: Element, path: string, depth: number) => {
    [...el.children].forEach((kid, i) => {
      const p = `${path}/${i}`;
      const kind = kid.localName.toLowerCase();
      if (!SHAPES.has(kind)) return;
      out.push({ path: p, name: shapeName(kid), kind, depth });
      if (kind === "g" || kind === "svg" || kind === "text") walk(kid, p, depth + 1);
    });
  };
  walk(doc.documentElement, "", 0);
  return out;
}

/** A paint or number a shape has, from its attribute or its inline style; the style wins, as in the browser. */
export function paintOf(el: Element, prop: "fill" | "stroke" | "stroke-width" | "opacity"): string | null {
  const style = /(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g;
  let found: string | null = null;
  for (const m of (el.getAttribute("style") ?? "").matchAll(style)) if (m[1] === prop) found = m[2]!.trim();
  return found ?? el.getAttribute(prop);
}

/** Sets a paint or number on a shape: in its inline style when the style already sets it, else as an attribute. */
export function setPaint(el: Element, prop: "fill" | "stroke" | "stroke-width" | "opacity", value: string): void {
  const style = el.getAttribute("style") ?? "";
  const re = new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*`);
  if (re.test(style)) el.setAttribute("style", style.replace(re, `$1${prop}:${value}`));
  else el.setAttribute(prop, value);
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
