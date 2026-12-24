import { BringToFront, ChevronDown, ChevronUp, Eye, EyeOff, GripVertical, Minus, Plus, SendToBack, Trash2 } from "lucide-react";
import { type ForwardedRef, forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fontImports, type Arrange, type Layer, type Prop, arrange, at, inheritedOf, isText, layers, paintOf, setText, textOf, parseSvg, placeBy, safeCopy, scaleAbout, serialize, setHidden, setName, setPaint, shapeName, translate } from "../svgedit";
import { beforeSettled } from "../settled";
import { useFrameNetwork } from "./FrameNetwork";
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
  /** Brings the selected shape forward or back among its siblings. */
  arrange: (to: Arrange) => void;
}

const ARRANGED: Record<Arrange, string> = { front: "Brought {} to the front", forward: "Brought {} forward", backward: "Sent {} backward", back: "Sent {} to the back" };

interface Props {
  content: string;
  width: number;
  height: number;
  selected: string | null;
  onSelect: (selection: Selection | null) => void;
  /** Writes the frame's new content, with a few words on what changed; `quiet` for a view change (hide, show). */
  onSave: (content: string, note: string, quiet?: boolean) => void;
}

const HEX = /^#(?:[0-9a-f]{3}){1,2}$/i;
/** Fonts every machine has, offered in the Font field; any other name may be typed. */
export const FONTS = ["system-ui, sans-serif", "Georgia, serif", "ui-serif, Georgia, serif", "Helvetica, Arial, sans-serif", "ui-rounded, system-ui, sans-serif", "ui-monospace, monospace", "Times New Roman, serif"];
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
  const cdns = useFrameNetwork();
  const list: Layer[] = useMemo(() => (doc ? layers(doc) : []), [doc]);

  // The web fonts the drawing imports are loaded in the page (a shadow root's own @font-face rules are ignored).
  useEffect(() => {
    if (!cdns) return;
    for (const href of fontImports(content)) {
      if ([...document.querySelectorAll<HTMLLinkElement>("link[data-slate-font]")].some((l) => l.href === href)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.referrerPolicy = "no-referrer";
      link.dataset.slateFont = "";
      document.head.append(link);
    }
  }, [content, cdns]);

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
    const svg = safeCopy(content, cdns);
    if (!svg) return;
    if (!svg.getAttribute("viewBox")) svg.setAttribute("viewBox", `0 0 ${svg.getAttribute("width") ?? width} ${svg.getAttribute("height") ?? height}`);
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    const style = document.createElement("style");
    style.textContent = ":host{display:block} svg{display:block;width:100%;height:100%;overflow:visible} [data-k]:not(svg){cursor:pointer}";
    root.append(style, svg);
    setTick((n) => n + 1);
    // (The host is there only once the stage has been measured.)
  }, [content, width, height, scale > 0, cdns]);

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
  // When the frame changes (renamed, recoloured, by an agent too), the selection told to the agent is told again.
  const told = useRef(content);
  useEffect(() => {
    if (told.current === content) return;
    told.current = content;
    if (selected && doc && at(doc, selected)) onSelect(selection(selected));
  }, [content]);

  /** The markup as last written here: edits made before the server answers build on each other, not on the old one. */
  const latest = useRef(content);
  useEffect(() => {
    latest.current = content;
  }, [content]);
  /**
   * Applies a change to the original markup and saves it. A change that moves the shape in the document returns its new
   * path, and the selection follows it.
   */
  const commit = (path: string, change: (el: Element) => string | void, note: string, quiet = false) => {
    const fresh = parseSvg(latest.current);
    const el = fresh ? at(fresh, path) : null;
    if (!fresh || !el) return;
    const moved = change(el);
    const before = latest.current;
    latest.current = serialize(fresh);
    if (latest.current === before) return;
    onSave(latest.current, note, quiet);
    if (typeof moved === "string" && moved !== path && path === selected) {
      onSelect({ path: moved, name: shapeName(el), kind: el.localName, markup: new XMLSerializer().serializeToString(el).slice(0, 4000) });
    }
  };
  const reorder = (path: string, to: Arrange) => commit(path, (orig) => arrange(orig, to), ARRANGED[to].replace("{}", nameOf(path)));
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
    arrange: (to) => selected && reorder(selected, to),
  }));

  // The layers list: drag a row onto another of the same parent to put it in front of or behind it; double-click a
  // name to rename it; the eye hides or shows the shape.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<{ path: string; above: boolean } | null>(null);
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const drop = (target: string, above: boolean) => {
    const from = dragged;
    setDragged(null);
    setOver(null);
    if (!from || from === target || parentOf(from) !== parentOf(target)) return;
    commit(
      from,
      (orig) => {
        const other = at(orig.ownerDocument, target);
        return other ? placeBy(orig, other, above) : undefined;
      },
      `Moved ${nameOf(from)} ${above ? "in front of" : "behind"} ${nameOf(target)}`,
    );
  };

  // A drag moves the selected shape; a click elsewhere selects what is under it.
  const drag = useRef<{ path: string; x: number; y: number; lastX: number; lastY: number; moved: boolean } | null>(null);
  /** What the last press landed on: the pointer is captured, so a double-click itself lands on the stage. */
  const pressed = useRef<Element | null>(null);
  const down = (e: React.PointerEvent) => {
    const target = e.nativeEvent.composedPath()[0] as Element | undefined;
    pressed.current = target ?? null;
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

  // A double-click on a text edits its words in place, over the drawing.
  const [typing, setTyping] = useState<string | null>(null);
  const dbl = () => {
    const target = pressed.current;
    let hit = target?.closest?.("[data-k]") ?? null;
    while (hit && hit.parentElement && ["tspan", "textpath"].includes(hit.localName.toLowerCase())) hit = hit.parentElement.closest("[data-k]");
    const path = hit && hit.localName.toLowerCase() === "text" ? hit.getAttribute("data-k") : null;
    const orig = path && doc ? at(doc, path) : null;
    if (!path || !orig || textOf(orig) === null) return;
    if (path !== selected) select(path);
    setTyping(path);
  };

  const el = selected && doc ? at(doc, selected) : null;
  const typed = typing && doc ? at(doc, typing) : null;
  return (
    <div className={styles.editor}>
      <div
        ref={stage}
        className={styles.stage}
        onDoubleClick={dbl}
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
        {box && typed && typing === selected && (
          <input
            className={`input ${styles.typing}`}
            aria-label="Text"
            autoFocus
            defaultValue={textOf(typed) ?? ""}
            style={{ left: box.x - 4, top: box.y + box.height / 2 - 16, width: Math.max(box.width + 8, 180) }}
            onPointerDown={(e) => e.stopPropagation()}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.currentTarget.value = textOf(typed) ?? "";
                e.currentTarget.blur();
              }
            }}
            onBlur={(e) => {
              const path = typing;
              const text = e.currentTarget.value;
              setTyping(null);
              if (path && text !== textOf(typed)) commit(path, (orig) => void setText(orig, text), `Changed the text of ${nameOf(path)} to “${text.slice(0, 40)}”`);
            }}
          />
        )}
      </div>
      <aside className={styles.panel} aria-label="Layers">
        <h3>Layers</h3>
        <ul className={styles.layers}>
          {list.map((l) => (
            <li
              key={l.path}
              className={styles.layerRow}
              data-layer={l.path}
              data-hidden={l.hidden || undefined}
              data-drop={over?.path === l.path ? (over.above ? "above" : "below") : undefined}
              draggable={renaming !== l.path}
              onDragStart={(e) => {
                setDragged(l.path);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", l.name);
              }}
              onDragOver={(e) => {
                if (!dragged || dragged === l.path || parentOf(dragged) !== parentOf(l.path)) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const above = e.clientY < r.top + r.height / 2;
                if (over?.path !== l.path || over.above !== above) setOver({ path: l.path, above });
              }}
              onDragLeave={() => setOver((o) => (o?.path === l.path ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(l.path, over?.path === l.path ? over.above : true);
              }}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
            >
              <span className={styles.grip} aria-hidden="true">
                <GripVertical size={12} strokeWidth={1.5} />
              </span>
              {renaming === l.path ? (
                <input
                  className={`input ${styles.rename}`}
                  aria-label="Layer name"
                  autoFocus
                  defaultValue={l.name}
                  style={{ marginLeft: l.depth * 14 }}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = l.name;
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    setRenaming(null);
                    const name = e.currentTarget.value.trim();
                    if (name !== l.name) commit(l.path, (orig) => setName(orig, name), name ? `Renamed ${l.name} to ${name}` : `Cleared the name of ${l.name}`);
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={styles.layer}
                  style={{ paddingLeft: 4 + l.depth * 14 }}
                  aria-current={l.path === selected || undefined}
                  title="Click to select, double-click to rename, drag to reorder"
                  onClick={() => select(l.path === selected ? null : l.path)}
                  onDoubleClick={() => setRenaming(l.path)}
                >
                  <span className={styles.kind}>{l.kind}</span> {l.name}
                </button>
              )}
              <button
                type="button"
                className={styles.eye}
                aria-label={`${l.hidden ? "Show" : "Hide"} ${l.name}`}
                aria-pressed={l.hidden}
                title={l.hidden ? "Show" : "Hide"}
                onClick={() => commit(l.path, (orig) => setHidden(orig, !l.hidden), `${l.hidden ? "Showed" : "Hid"} ${l.name}`, true)}
              >
                {l.hidden ? <EyeOff size={13} strokeWidth={1.5} /> : <Eye size={13} strokeWidth={1.5} />}
              </button>
            </li>
          ))}
        </ul>
        {el && selected && <Properties key={`${selected}:${content.length}`} el={el} name={nameOf(selected)} onArrange={(to) => reorder(selected, to)} onRename={() => setRenaming(selected)} onChange={(change, note) => commit(selected, change, note)} onPreview={(change) => {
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
        {!selected && <p className={styles.hint}>Click a shape, or a layer, to change it; double-click a text to change its words. Drag it on the drawing to move it, or in the list to reorder it; double-click a layer to rename it.</p>}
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
  onArrange,
  onRename,
}: {
  el: Element;
  name: string;
  onArrange: (to: Arrange) => void;
  onRename: () => void;
  onChange: (change: (el: Element) => string | void, note: string) => void;
  onPreview: (change: (el: Element) => void) => void;
  onScale: (factor: number) => void;
  onRemove: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(
    () =>
      beforeSettled(() => {
        if (timer.current) clearTimeout(timer.current);
        pending.current?.();
      }),
    [],
  );
  const set = (prop: Prop, value: string) => {
    const change = (target: Element) => setPaint(target, prop, value);
    onPreview(change);
    if (timer.current) clearTimeout(timer.current);
    pending.current = () => {
      pending.current = null;
      onChange(change, `Changed the ${prop.replace("-", " ")} of ${name}`);
    };
    timer.current = setTimeout(() => pending.current?.(), 500);
  };
  const paint = (prop: "fill" | "stroke") => {
    const value = paintOf(el, prop);
    return (
      <label className={styles.prop}>
        <span>{prop === "fill" ? "Fill" : "Stroke"}</span>
        {value === null || HEX.test(value) ? (
          <>
            <input type="color" aria-label={prop === "fill" ? "Fill" : "Stroke"} defaultValue={value ? full(value) : "#000000"} onChange={(e) => set(prop, e.target.value)} />
            <code>{value ?? "none"}</code>
          </>
        ) : (
          <input className="input" aria-label={prop === "fill" ? "Fill" : "Stroke"} defaultValue={value} onChange={(e) => set(prop, e.target.value)} />
        )}
      </label>
    );
  };
  const opacity = Number(paintOf(el, "opacity") ?? 1);
  const text = isText(el) ? textOf(el) : null;
  const font = (prop: Prop, label: string, input: (value: string, placeholder: string) => React.ReactNode) => (
    <label className={styles.prop}>
      <span>{label}</span>
      {input(paintOf(el, prop) ?? "", inheritedOf(el, prop) ?? "")}
    </label>
  );
  return (
    <section className={styles.props} aria-label="Properties">
      <h3>
        <button type="button" className={styles.nameButton} title="Rename" onClick={onRename}>
          {name}
        </button>
      </h3>
      <div className={styles.row} role="group" aria-label="Arrange">
        <span className={styles.rowLabel}>Arrange</span>
        <span className={styles.grow} />
        <button type="button" className={`btn ${styles.small}`} aria-label="Bring to front" title="Bring to front (⇧⌘])" onClick={() => onArrange("front")}>
          <BringToFront size={14} strokeWidth={1.5} />
        </button>
        <button type="button" className={`btn ${styles.small}`} aria-label="Bring forward" title="Bring forward (⌘])" onClick={() => onArrange("forward")}>
          <ChevronUp size={14} strokeWidth={1.5} />
        </button>
        <button type="button" className={`btn ${styles.small}`} aria-label="Send backward" title="Send backward (⌘[)" onClick={() => onArrange("backward")}>
          <ChevronDown size={14} strokeWidth={1.5} />
        </button>
        <button type="button" className={`btn ${styles.small}`} aria-label="Send to back" title="Send to back (⇧⌘[)" onClick={() => onArrange("back")}>
          <SendToBack size={14} strokeWidth={1.5} />
        </button>
      </div>
      {isText(el) && (
        <div className={styles.textProps} role="group" aria-label="Text">
          <label className={styles.prop}>
            <span>Text</span>
            {text === null ? (
              <code title="Its words are in several runs; edit the frame as text">several runs</code>
            ) : (
              <input
                className="input"
                aria-label="Words"
                defaultValue={text}
                // Shown as typed, saved when the field is left (or Enter), so the field keeps its place while typing.
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onChange={(e) => {
                  const value = e.target.value;
                  onPreview((target) => void setText(target, value));
                }}
                onBlur={(e) => {
                  const value = e.target.value;
                  if (value !== text) onChange((target) => void setText(target, value), `Changed the text of ${name} to “${value.slice(0, 40)}”`);
                }}
              />
            )}
          </label>
          {font("font-family", "Font", (value, placeholder) => (
            <>
              <input className="input" aria-label="Font" list="slate-fonts" defaultValue={value} placeholder={placeholder || "inherited"}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onChange={(e) => {
                  const v = e.target.value;
                  onPreview((target) => setPaint(target, "font-family", v));
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== value) onChange((target) => (v ? setPaint(target, "font-family", v) : target.removeAttribute("font-family")), `Changed the font of ${name}`);
                }}
              />
              <datalist id="slate-fonts">
                {FONTS.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </>
          ))}
          {font("font-size", "Size", (value, placeholder) => (
            <input className="input" type="number" min={1} step={1} aria-label="Font size" defaultValue={value} placeholder={placeholder} onChange={(e) => set("font-size", e.target.value)} />
          ))}
          {font("letter-spacing", "Spacing", (value, placeholder) => (
            <input className="input" type="number" step={0.5} aria-label="Letter spacing" defaultValue={value} placeholder={placeholder || "0"} onChange={(e) => set("letter-spacing", e.target.value)} />
          ))}
          {font("font-weight", "Weight", (value, placeholder) => (
            <select className="input" aria-label="Font weight" defaultValue={value} onChange={(e) => set("font-weight", e.target.value)}>
              <option value="">{placeholder ? `inherited (${placeholder})` : "normal"}</option>
              {["300", "400", "500", "600", "700", "800", "900"].map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
              {value && !/^\d+$/.test(value) && <option value={value}>{value}</option>}
            </select>
          ))}
          {font("font-style", "Style", (value) => (
            <select className="input" aria-label="Font style" defaultValue={value} onChange={(e) => set("font-style", e.target.value)}>
              <option value="">normal</option>
              <option value="italic">italic</option>
            </select>
          ))}
        </div>
      )}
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
