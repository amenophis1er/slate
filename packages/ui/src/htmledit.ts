/**
 * An HTML frame's elements, picked and changed in place. The page runs in its sandboxed frame as always; a copy of its
 * source has each element stamped with its path (`data-slate-k`), and a small script added to it tells slate which
 * element is under a click, outlines the selection, previews a change, and lets a double-click edit words in place.
 * Every change is made on the original source, not the running page, and written back as the frame's next iteration.
 *
 * Elements are addressed by their position from `<body>`: the indices of element children, `/0/2/1`.
 */

export const STAMP = "data-slate-k";
/** Elements that are not drawn, or are not the page's own: never listed or picked. */
const UNSEEN = new Set(["script", "style", "link", "meta", "template", "noscript", "title", "base"]);

/** The source parsed as a page (scripts do not run in it). */
export function parseHtml(content: string): Document {
  return new DOMParser().parseFromString(content, "text/html");
}

/** Whether the source is a whole document (a doctype or `<html>`), not a fragment of one. */
export function isWholeDocument(content: string): boolean {
  return /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype|html[\s>])/i.test(content);
}

/** The page written back in the shape it came in: a whole document, or the fragment (its head's part, then its body's). */
export function serializeHtml(doc: Document, whole: boolean): string {
  if (whole) return `<!doctype html>\n${doc.documentElement.outerHTML}`;
  return `${doc.head.innerHTML}${doc.body.innerHTML}`;
}

/** The element at a path from `<body>`. */
export function at(doc: Document, path: string): Element | null {
  let el: Element | null = doc.body;
  for (const part of path.split("/").filter(Boolean)) el = el?.children[Number(part)] ?? null;
  return el && el !== doc.body ? el : null;
}

/** The path of an element from `<body>`. */
export function pathOf(el: Element): string {
  const parts: number[] = [];
  let here: Element | null = el;
  while (here?.parentElement && here.localName !== "body") {
    parts.unshift([...here.parentElement.children].indexOf(here));
    here = here.parentElement;
  }
  return parts.map((n) => `/${n}`).join("");
}

const seen = (el: Element) => !UNSEEN.has(el.localName.toLowerCase());

/** Stamps each element of the body with its path; an inline SVG is one element, its insides are not picked apart. */
export function stamp(doc: Document): void {
  const walk = (el: Element, path: string) => {
    [...el.children].forEach((kid, i) => {
      const p = `${path}/${i}`;
      if (!seen(kid)) return;
      kid.setAttribute(STAMP, p);
      if (kid.localName.toLowerCase() !== "svg") walk(kid, p);
    });
  };
  walk(doc.body, "");
}

/** Tags that sit inside a line of text: a line made only of these is edited as one, in place. */
export const INLINE = new Set(["span", "b", "strong", "i", "em", "a", "br", "small", "mark", "u", "s", "sub", "sup", "code", "abbr", "time", "q", "wbr"]);

/**
 * Sets an element's content to a line of text edited in place: only text and the inline tags above are kept (anything
 * else is unwrapped to its text), and no handler, script link or stamp survives.
 */
export function setInlineHtml(el: Element, html: string): void {
  const box = el.ownerDocument.createElement("div");
  box.innerHTML = html;
  const walk = (node: Element) => {
    for (const kid of [...node.children]) {
      walk(kid);
      if (!INLINE.has(kid.localName.toLowerCase())) {
        kid.replaceWith(...kid.childNodes);
        continue;
      }
      for (const attr of [...kid.attributes]) {
        const n = attr.name.toLowerCase();
        if (n.startsWith("on") || n === STAMP || n === "contenteditable" || /^\s*javascript:/i.test(attr.value)) kid.removeAttribute(attr.name);
      }
    }
  };
  walk(box);
  el.replaceChildren(...box.childNodes);
}

/** Has words of its own and no elements inside: its text can be edited as one run. */
export const isLeafText = (el: Element) => el.children.length === 0 && (el.textContent ?? "").trim() !== "" && !["svg", "textarea"].includes(el.localName.toLowerCase());

/** The words of an element with no elements inside; null otherwise. */
export function textOf(el: Element): string | null {
  return el.children.length === 0 && el.localName.toLowerCase() !== "svg" ? (el.textContent ?? "") : null;
}

/** Sets the words of an element with no elements inside; false otherwise. */
export function setText(el: Element, text: string): boolean {
  if (textOf(el) === null) return false;
  el.textContent = text;
  return true;
}

/** What an element is called in the layers list: its name, id or label, else its tag (and class, and its words). */
export function elementName(el: Element): string {
  const label = el.getAttribute("data-name") || el.getAttribute("id") || el.getAttribute("aria-label");
  if (label) return label;
  const tag = el.localName.toLowerCase();
  const cls = (el.getAttribute("class") ?? "").trim().split(/\s+/)[0];
  const words = el.children.length === 0 ? (el.textContent ?? "").trim().replace(/\s+/g, " ") : "";
  const placeholder = el.getAttribute("placeholder") || el.getAttribute("alt") || "";
  const said = words || placeholder;
  return `${cls ? `${tag}.${cls}` : tag}${said ? ` “${said.slice(0, 28)}${said.length > 28 ? "…" : ""}”` : ""}`;
}

export interface HtmlLayer {
  path: string;
  name: string;
  kind: string;
  depth: number;
  hidden: boolean;
}

/** The page's elements in document order, top of the page first, with their depth. */
export function htmlLayers(doc: Document): HtmlLayer[] {
  const out: HtmlLayer[] = [];
  const walk = (el: Element, path: string, depth: number) => {
    [...el.children].forEach((kid, i) => {
      if (!seen(kid)) return;
      const p = `${path}/${i}`;
      const kind = kid.localName.toLowerCase();
      out.push({ path: p, name: elementName(kid), kind, depth, hidden: isHidden(kid) });
      if (kind !== "svg") walk(kid, p, depth + 1);
    });
  };
  walk(doc.body, "", 0);
  return out;
}

/** The CSS properties the editor reads and sets, inline on the element. */
export type StyleProp =
  | "color"
  | "background-color"
  | "font-family"
  | "font-size"
  | "font-weight"
  | "font-style"
  | "text-align"
  | "padding"
  | "margin"
  | "border-radius"
  | "opacity";
export const STYLE_PROPS: StyleProp[] = ["color", "background-color", "font-family", "font-size", "font-weight", "font-style", "text-align", "padding", "margin", "border-radius", "opacity"];

/** A property the element sets inline; null when it does not (it then has the page's). */
export function styleOf(el: Element, prop: StyleProp): string | null {
  return (el as HTMLElement).style?.getPropertyValue(prop) || null;
}

/** Sets a property inline; an empty value takes it off, and an empty style attribute goes. */
export function setStyle(el: Element, prop: StyleProp | "display", value: string): void {
  const style = (el as HTMLElement).style;
  if (value.trim()) style.setProperty(prop, value.trim());
  else style.removeProperty(prop);
  if (!el.getAttribute("style")?.trim()) el.removeAttribute("style");
}

export const isHidden = (el: Element) => (el as HTMLElement).style?.getPropertyValue("display") === "none";

export function setHidden(el: Element, hidden: boolean): void {
  setStyle(el, "display", hidden ? "none" : "");
}

/** Names an element for the layers list (`data-name`); an empty name takes it off. */
export function setName(el: Element, name: string): void {
  if (name.trim()) el.setAttribute("data-name", name.trim());
  else el.removeAttribute("data-name");
}

export type Order = "first" | "earlier" | "later" | "last";

/** Moves an element among its shown siblings: first, one earlier, one later, last. Returns its new path. */
export function reorder(el: Element, to: Order): string {
  const parent = el.parentElement!;
  const sibs = [...parent.children].filter(seen);
  const i = sibs.indexOf(el);
  const target = to === "last" ? sibs.length - 1 : to === "first" ? 0 : to === "later" ? Math.min(sibs.length - 1, i + 1) : Math.max(0, i - 1);
  if (target !== i) {
    const other = sibs[target]!;
    if (target > i) other.after(el);
    else other.before(el);
  }
  return pathOf(el);
}

/** Puts an element just before (`before`) or after another of the same parent, as a drop in the layers list does. */
export function placeNear(el: Element, other: Element, before: boolean): string {
  if (el === other || el.parentElement !== other.parentElement) return pathOf(el);
  if (before) other.before(el);
  else other.after(el);
  return pathOf(el);
}

/** A copy of the element right after it. Returns the copy's path. */
export function duplicate(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  if (copy.id) copy.removeAttribute("id");
  el.after(copy);
  return pathOf(copy);
}

/** `rgb(…)`/`rgba(…)` as `#rrggbb` (for a colour field); null when it is not one, or is see-through. */
export function rgbToHex(value: string | null | undefined): string | null {
  if (!value) return null;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return `#${[...value.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(value.trim());
  if (!m) return null;
  if (m[4] !== undefined && Number.parseFloat(m[4]) === 0) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * First in the page's head: takes an undo or a redo until the script below runs, at the end of the body. The page is
 * loaded again for each undo, and the next key often comes while it is; one that nobody hears is lost.
 */
const EARLY = (version: number) => `(() => {
  const onKey = (e) => {
    const t = e.target;
    if (!(e.metaKey || e.ctrlKey) || !["z", "y", "Z", "Y"].includes(e.key) || (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)))) return;
    e.preventDefault();
    parent.postMessage({ slate: 1, v: ${version}, type: "key", key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey }, "*");
  };
  addEventListener("keydown", onKey, true);
  addEventListener("slate-ready", () => removeEventListener("keydown", onKey, true), { once: true });
})();`;

/**
 * The script added to the page in the frame. It speaks with slate by messages only (the frame is an origin of its own):
 * it says which element a click picked and how it looks, outlines the selection and what is under the pointer, applies
 * a change slate previews, and edits an element's words in place on a double-click. In "try" mode it stays out of the way.
 */
const AGENT = (version: number) => `(() => {
  const K = ${JSON.stringify(STAMP)}, V = ${version};
  let edit = true, sel = null, hover = null, typing = null, before = "";
  const post = (m) => parent.postMessage(Object.assign({ slate: 1, v: V }, m), "*");
  const box = (border) => {
    const d = document.createElement("div");
    d.style.cssText = "all:initial;position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;display:none;border-radius:2px;border:" + border;
    document.documentElement.appendChild(d);
    return d;
  };
  const out = box("1.5px solid #2f6fed"), over = box("1px dashed #2f6fed");
  const find = (p) => (p ? document.querySelector("[" + K + '="' + CSS.escape(p) + '"]') : null);
  const place = (d, el) => {
    if (!el || !el.isConnected) { d.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    d.style.display = "block"; d.style.left = r.left - 1 + "px"; d.style.top = r.top - 1 + "px"; d.style.width = r.width + 2 + "px"; d.style.height = r.height + 2 + "px";
  };
  const tick = () => { place(out, edit ? find(sel) : null); place(over, edit && hover !== sel ? find(hover) : null); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const pick = (t) => { const el = t && t.closest ? t.closest("[" + K + "]") : null; return el ? el.getAttribute(K) : null; };
  const looks = (el) => {
    const c = getComputedStyle(el);
    const o = {};
    for (const p of ${JSON.stringify(STYLE_PROPS)}) o[p] = c.getPropertyValue(p);
    return o;
  };
  const tell = () => { const el = find(sel); if (el) post({ type: "looks", path: sel, looks: looks(el) }); };
  addEventListener("pointermove", (e) => { hover = edit ? pick(e.target) : null; }, true);
  document.addEventListener("pointerleave", () => { hover = null; });
  const stop = (e) => {
    if (!edit || (typing && typing.contains(e.target))) return false;
    e.preventDefault(); e.stopImmediatePropagation(); return true;
  };
  for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "auxclick", "submit", "touchstart"]) addEventListener(t, stop, { capture: true, passive: false });
  addEventListener("click", (e) => { if (stop(e) && e.detail < 2) post({ type: "pick", path: pick(e.target) }); }, true);
  const INLINE = new Set(${JSON.stringify([...INLINE])});
  const inlineOnly = (el) => [...el.querySelectorAll("*")].every((k) => INLINE.has(k.localName));
  // Its markup as written: without the stamps, or the line break a browser leaves at the end of an edit.
  const markupOf = (html) => {
    const copy = document.createElement("div");
    copy.innerHTML = html;
    for (const k of copy.querySelectorAll("[" + K + "]")) k.removeAttribute(K);
    return copy.innerHTML.replace(/<br>$/, "");
  };
  let rich = false;
  const finish = (save) => {
    const el = typing; if (!el) return;
    typing = null; el.removeAttribute("contenteditable");
    if (!save) { if (rich) el.innerHTML = before; else el.textContent = before; return; }
    if (rich) { const html = markupOf(el.innerHTML); if (html !== markupOf(before)) post({ type: "html", path: el.getAttribute(K), html }); }
    else if (el.textContent !== before) post({ type: "text", path: el.getAttribute(K), text: el.textContent });
  };
  addEventListener("dblclick", (e) => {
    if (!edit) return;
    e.preventDefault(); e.stopImmediatePropagation();
    let el = e.target && e.target.closest ? e.target.closest("[" + K + "]") : null;
    // A word inside a line (a span, a bold word) edits the whole line, when the line holds only such words.
    while (el && INLINE.has(el.localName) && el.parentElement && el.parentElement.hasAttribute(K) && inlineOnly(el.parentElement)) el = el.parentElement;
    if (!el || !el.textContent.trim() || !inlineOnly(el) || el.localName === "svg") return;
    rich = el.children.length > 0;
    typing = el; before = rich ? el.innerHTML : el.textContent;
    el.setAttribute("contenteditable", rich ? "true" : "plaintext-only");
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el.addEventListener("blur", () => finish(true), { once: true });
  }, true);
  addEventListener("keydown", (e) => {
    if (typing) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); typing.blur(); }
      else if (e.key === "Escape") { e.preventDefault(); const el = typing; finish(false); el.blur(); }
      return;
    }
    if (!edit) return;
    const t = e.target;
    if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
    const mod = e.metaKey || e.ctrlKey;
    if (["Escape", "Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) || (mod && ["z", "y", "Z", "Y"].includes(e.key)) || (mod && (e.code === "BracketLeft" || e.code === "BracketRight"))) {
      e.preventDefault();
      post({ type: "key", key: e.key, code: e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey });
    }
  }, true);
  addEventListener("message", (e) => {
    if (e.source !== parent || !e.data || e.data.slate !== 1) return;
    const m = e.data;
    if (m.type === "mode") { edit = !!m.edit; hover = null; }
    else if (m.type === "select") { sel = m.path || null; tell(); }
    else if (m.type === "style") { const el = find(m.path); if (el) { if (m.value) el.style.setProperty(m.prop, m.value); else el.style.removeProperty(m.prop); } }
    else if (m.type === "text") { const el = find(m.path); if (el && el.children.length === 0) el.textContent = m.text; }
  });
  addEventListener("resize", tell);
  dispatchEvent(new Event("slate-ready"));
  post({ type: "ready" });
})();`;

/**
 * The page as it runs in the editor: its source stamped with paths, the editor's script last in its body, and what
 * hears an undo before that script runs first in its head. Its messages carry `version`, so one from a page about to be
 * replaced (its paths out of date) can be told apart.
 */
export function editablePage(content: string, version = 0): string {
  const doc = parseHtml(content);
  stamp(doc);
  const early = doc.createElement("script");
  early.textContent = EARLY(version);
  doc.head.prepend(early);
  const script = doc.createElement("script");
  script.textContent = AGENT(version);
  doc.body.append(script);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

/** Google Fonts offered for a page when its project allows the CDNs: a family, the weights asked for, its fallback. */
export const GOOGLE_FONTS: { family: string; axis: string; fallback: string }[] = [
  { family: "Inter", axis: "wght@300..900", fallback: "sans-serif" },
  { family: "DM Sans", axis: "wght@100..1000", fallback: "sans-serif" },
  { family: "Manrope", axis: "wght@200..800", fallback: "sans-serif" },
  { family: "Montserrat", axis: "wght@100..900", fallback: "sans-serif" },
  { family: "Poppins", axis: "wght@300;400;500;600;700;800", fallback: "sans-serif" },
  { family: "Rubik", axis: "wght@300..900", fallback: "sans-serif" },
  { family: "Sora", axis: "wght@100..800", fallback: "sans-serif" },
  { family: "Space Grotesk", axis: "wght@300..700", fallback: "sans-serif" },
  { family: "Work Sans", axis: "wght@100..900", fallback: "sans-serif" },
  { family: "Anton", axis: "", fallback: "Impact, sans-serif" },
  { family: "Archivo Black", axis: "", fallback: "sans-serif" },
  { family: "Barlow Condensed", axis: "wght@300;400;500;600;700;800", fallback: "'Arial Narrow', sans-serif" },
  { family: "Bebas Neue", axis: "", fallback: "Impact, sans-serif" },
  { family: "Oswald", axis: "wght@200..700", fallback: "'Arial Narrow', sans-serif" },
  { family: "Roboto Condensed", axis: "wght@100..900", fallback: "'Arial Narrow', sans-serif" },
  { family: "Teko", axis: "wght@300..700", fallback: "Impact, sans-serif" },
  { family: "Fraunces", axis: "wght@100..900", fallback: "Georgia, serif" },
  { family: "Instrument Serif", axis: "", fallback: "Georgia, serif" },
  { family: "Playfair Display", axis: "wght@400..900", fallback: "Georgia, serif" },
  { family: "JetBrains Mono", axis: "wght@100..800", fallback: "ui-monospace, monospace" },
];

/** The font-family value a Google Font is set with: its name, then its fallback. */
export const googleFontValue = (f: (typeof GOOGLE_FONTS)[number]) => `'${f.family}', ${f.fallback}`;

/** The Google Font a font-family value starts with, if it is one of those offered. */
export function googleFontOf(value: string): (typeof GOOGLE_FONTS)[number] | null {
  const first = value.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "").toLowerCase() ?? "";
  return GOOGLE_FONTS.find((f) => f.family.toLowerCase() === first) ?? null;
}

const fontHref = (f: (typeof GOOGLE_FONTS)[number]) => `https://fonts.googleapis.com/css2?family=${f.family.replace(/ /g, "+")}${f.axis ? `:${f.axis}` : ""}&display=swap`;

/** Makes the page load a Google Font: a stylesheet link in its head, once. */
export function addGoogleFont(doc: Document, font: (typeof GOOGLE_FONTS)[number]): void {
  const name = `family=${font.family.replace(/ /g, "+")}`;
  const has = [...doc.querySelectorAll('link[rel="stylesheet"]')].some((l) => {
    const href = l.getAttribute("href") ?? "";
    return href.startsWith("https://fonts.googleapis.com/") && (href.includes(`${name}:`) || href.includes(`${name}&`) || href.endsWith(name));
  });
  if (has) return;
  const link = doc.createElement("link");
  link.setAttribute("rel", "stylesheet");
  link.setAttribute("href", fontHref(font));
  doc.head.append(link);
}
