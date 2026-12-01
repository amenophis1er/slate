import { Minus, Plus, Trash2 } from "lucide-react";
import { type ForwardedRef, forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Layer, at, layers, paintOf, parseSvg, safeCopy, scaleAbout, serialize, setPaint, translate } from "../svgedit";
import styles from "./SvgEditor.module.css";

/** A selected shape, as the focus tells agents. */
export interface Selection {
  path: string;
  name: string;
  kind: string;
  markup: string;
}

export interface SvgEditorHandle {
  /** Moves the selected shape by (dx, dy) screen pixels. */
  nudge: (dx: number, dy: number) => void;
  /** Removes the selected shape. */
  remove: () => void;
}

interface Props {
  content: string;
  width: number;
  height: number;
  selected: string | null;
  onSelect: (selection: Selection | null) => void;
  /** Writes the frame's new content, with a few words on what changed. */
  onSave: (content: string, note: string) => void;
}

const HEX = /^#(?:[0-9a-f]{3}){1,2}$/i;
const full = (hex: string) => (hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex);

/** Point (x, y) of the screen in the coordinates of `el`'s parent. */
function toParent(el: SVGGraphicsElement, x: number, y: number): DOMPoint {
  const parent = el.parentNode as SVGGraphicsElement;
  const m = parent.getScreenCTM();
  return m ? new DOMPoint(x, y).matrixTransform(m.inverse()) : new DOMPoint(x, y);
}

/**
 * An SVG frame drawn in the page from a cleaned copy (see svgedit.ts), in a shadow root of its own. A shape is
 * selected by a click on it or in the layers list, moved by a drag (or the arrow keys, through the handle), scaled,
 * recoloured, or removed. Each change is made on the original markup and saved as the frame's next iteration.
 */
export const SvgEditor = forwardRef(function SvgEditor({ content, width, height, selected, onSelect, onSave }: Props, ref: ForwardedRef<SvgEditorHandle>) {
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  /** Bumped when the drawing changes in place (a drag), so the outline follows. */
  const [tick, setTick] = useState(0);
  const doc = useMemo(() => parseSvg(content), [content]);
  const list: Layer[] = useMemo(() => (doc ? layers(doc) : []), [doc]);

  // Fit the drawing to the stage; an SVG may be drawn larger than its size.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setScale(Math.min((el.clientWidth - 32) / width, (el.clientHeight - 32) / height, 8));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);

  // Draw the clean copy into the shadow root.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    root.replaceChildren();
    const svg = safeCopy(content);
    if (!svg) return;
    if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${svg.getAttribute("width") ?? width} ${svg.getAttribute("height") ?? height}`);
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    const style = document.createElement("style");
    style.textContent = ":host{display:block} svg{display:block;width:100%;height:100%;overflow:visible} [data-k]:not(svg){cursor:pointer}";
    root.append(style, svg);
    setTick((n) => n + 1);
    // (The host is there only once the stage has been measured.)
  }, [content, width, height, scale > 0]);

  const shown = (path: string) => host.current?.shadowRoot?.querySelector<SVGGraphicsElement>(`[data-k="${CSS.escape(path)}"]`) ?? null;

  // The outline of the selected shape, over the drawing.
  useLayoutEffect(() => {
    const el = selected ? shown(selected) : null;
    const frame = stage.current?.getBoundingClientRect();
    if (!el || !frame) return setBox(null);
    const r = el.getBoundingClientRect();
    setBox(new DOMRect(r.left - frame.left, r.top - frame.top, r.width, r.height));
  }, [selected, tick, scale, content]);

  const selection = (path: string): Selection | null => {
    const el = doc ? at(doc, path) : null;
    if (!el) return null;
    const layer = list.find((l) => l.path === path);
    return { path, name: layer?.name ?? el.localName, kind: el.localName, markup: new XMLSerializer().serializeToString(el).slice(0, 4000) };
  };
  const select = (path: string | null) => onSelect(path ? selection(path) : null);

  /** The markup as last written here: edits made before the server answers build on each other, not on the old one. */
  const latest = useRef(content);
  useEffect(() => {
    latest.current = content;
  }, [content]);
  /** Applies a change to the original markup and saves it. */
  const commit = (path: string, change: (el: Element) => void, note: string) => {
    const fresh = parseSvg(latest.current);
    const el = fresh ? at(fresh, path) : null;
    if (!fresh || !el) return;
    change(el);
    latest.current = serialize(fresh);
    onSave(latest.current, note);
  };
  const nameOf = (path: string) => list.find((l) => l.path === path)?.name ?? "shape";

  /** Moves the selected shape by screen pixels: shown at once, saved as one change. */
  const move = (path: string, dx: number, dy: number, save: boolean) => {
    const el = shown(path);
    if (!el) return;
    const a = toParent(el, 0, 0);
    const b = toParent(el, dx, dy);
    if (save) commit(path, (orig) => translate(orig, b.x - a.x, b.y - a.y), `Moved ${nameOf(path)}`);
    else {
      translate(el, b.x - a.x, b.y - a.y);
      setTick((n) => n + 1);
    }
  };

  useImperativeHandle(ref, () => ({
    nudge: (dx, dy) => selected && move(selected, dx, dy, true),
    remove: () => {
      if (!selected) return;
      commit(selected, (el) => el.remove(), `Removed ${nameOf(selected)}`);
      onSelect(null);
    },
  }));

  // A drag moves the selected shape; a click elsewhere selects what is under it.
  const drag = useRef<{ path: string; x: number; y: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  const down = (e: React.PointerEvent) => {
    const target = e.nativeEvent.composedPath()[0] as Element | undefined;
    const hit = target?.closest?.("[data-k]");
    const path = hit && hit.localName !== "svg" ? hit.getAttribute("data-k") : null;
    // A first click picks the outermost shape under the root, as design tools do; a click inside the selection goes
    // one level deeper.
    let pick: string | null = null;
    if (path) {
      const parts = path.split("/").filter(Boolean);
      const prefix = (n: number) => `/${parts.slice(0, n).join("/")}`;
      pick = prefix(1);
      if (selected && (path === selected || path.startsWith(`${selected}/`))) {
        const depth = selected.split("/").filter(Boolean).length;
        pick = depth < parts.length ? prefix(depth + 1) : selected;
      }
    }
    if (!pick) {
      select(null);
      return;
    }
    if (pick !== selected) select(pick);
    drag.current = { path: pick, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    d.moved = true;
    move(d.path, e.clientX - d.lastX, e.clientY - d.lastY, false);
    d.lastX = e.clientX;
    d.lastY = e.clientY;
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      // The drawing moved in place step by step; the saved change is the whole drag.
      const el = shown(d.path);
      if (el) {
        const a = toParent(el, 0, 0);
        const b = toParent(el, e.clientX - d.x, e.clientY - d.y);
        commit(d.path, (orig) => translate(orig, b.x - a.x, b.y - a.y), `Moved ${nameOf(d.path)}`);
      }
    }
  };

  const el = selected && doc ? at(doc, selected) : null;
  return (
    <div className={styles.editor}>
      <div
        ref={stage}
        className={styles.stage}
        onPointerDown={down}
        onPointerMove={moveDrag}
        onPointerUp={up}
        onPointerCancel={() => {
          drag.current = null;
          setTick((n) => n + 1);
        }}
      >
        {scale > 0 && <div ref={host} className={styles.drawing} style={{ width: width * scale, height: height * scale }} data-testid="svg-drawing" />}
        {box && <div className={styles.outline} style={{ left: box.x - 2, top: box.y - 2, width: box.width + 4, height: box.height + 4 }} aria-hidden="true" />}
      </div>
      <aside className={styles.panel} aria-label="Layers">
        <h3>Layers</h3>
        <ul className={styles.layers}>
          {list.map((l) => (
            <li key={l.path}>
              <button type="button" className={styles.layer} style={{ paddingLeft: 8 + l.depth * 14 }} aria-current={l.path === selected || undefined} onClick={() => select(l.path === selected ? null : l.path)}>
                <span className={styles.kind}>{l.kind}</span> {l.name}
              </button>
            </li>
          ))}
        </ul>
        {el && selected && <Properties key={`${selected}:${content.length}`} el={el} name={nameOf(selected)} onChange={(change, note) => commit(selected, change, note)} onPreview={(change) => {
          const shownEl = shown(selected);
          if (shownEl) change(shownEl);
        }} onScale={(factor) => {
          const shownEl = shown(selected);
          if (!shownEl) return;
          const b = shownEl.getBBox();
          const m = (shownEl.parentNode as SVGGraphicsElement).getScreenCTM()?.inverse().multiply(shownEl.getScreenCTM()!);
          const c = m ? new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m) : new DOMPoint(b.x + b.width / 2, b.y + b.height / 2);
          commit(selected, (orig) => scaleAbout(orig, factor, c.x, c.y), `${factor > 1 ? "Enlarged" : "Shrank"} ${nameOf(selected)}`);
        }} onRemove={() => {
          commit(selected, (orig) => orig.remove(), `Removed ${nameOf(selected)}`);
          onSelect(null);
        }} />}
        {!selected && <p className={styles.hint}>Click a shape, or a layer, to change it. Drag to move it; the arrow keys nudge it.</p>}
      </aside>
    </div>
  );
});

/** The selected shape's paints and size. Colours show at once and are saved a moment after the last change. */
function Properties({
  el,
  name,
  onChange,
  onPreview,
  onScale,
  onRemove,
}: {
  el: Element;
  name: string;
  onChange: (change: (el: Element) => void, note: string) => void;
  onPreview: (change: (el: Element) => void) => void;
  onScale: (factor: number) => void;
  onRemove: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const set = (prop: "fill" | "stroke" | "stroke-width" | "opacity", value: string) => {
    const change = (target: Element) => setPaint(target, prop, value);
    onPreview(change);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => onChange(change, `Changed the ${prop.replace("-", " ")} of ${name}`), 500);
  };
  const paint = (prop: "fill" | "stroke") => {
    const value = paintOf(el, prop);
    return (
      <label className={styles.prop}>
        <span>{prop === "fill" ? "Fill" : "Stroke"}</span>
        {value === null || HEX.test(value) ? (
          <input type="color" aria-label={prop === "fill" ? "Fill" : "Stroke"} defaultValue={value ? full(value) : "#000000"} onChange={(e) => set(prop, e.target.value)} />
        ) : (
          <input className="input" aria-label={prop === "fill" ? "Fill" : "Stroke"} defaultValue={value} onChange={(e) => set(prop, e.target.value)} />
        )}
        <code>{value ?? "none"}</code>
      </label>
    );
  };
  const opacity = Number(paintOf(el, "opacity") ?? 1);
  return (
    <section className={styles.props} aria-label="Properties">
      <h3>{name}</h3>
      {paint("fill")}
      {paint("stroke")}
      <label className={styles.prop}>
        <span>Stroke width</span>
        <input className="input" type="number" min={0} step={0.5} aria-label="Stroke width" defaultValue={paintOf(el, "stroke-width") ?? ""} onChange={(e) => set("stroke-width", e.target.value)} />
      </label>
      <label className={styles.prop}>
        <span>Opacity</span>
        <input type="range" min={0} max={1} step={0.05} aria-label="Opacity" defaultValue={Number.isFinite(opacity) ? opacity : 1} onChange={(e) => set("opacity", e.target.value)} />
      </label>
      <div className={styles.row}>
        <button type="button" className={`btn ${styles.small}`} aria-label="Shrink" title="10% smaller" onClick={() => onScale(1 / 1.1)}>
          <Minus size={14} strokeWidth={1.5} />
        </button>
        <span className={styles.rowLabel}>Size</span>
        <button type="button" className={`btn ${styles.small}`} aria-label="Enlarge" title="10% larger" onClick={() => onScale(1.1)}>
          <Plus size={14} strokeWidth={1.5} />
        </button>
        <span className={styles.grow} />
        <button type="button" className={`btn ${styles.small}`} onClick={onRemove} title="Remove this shape (Delete)">
          <Trash2 size={14} strokeWidth={1.5} /> Remove
        </button>
      </div>
    </section>
  );
}
