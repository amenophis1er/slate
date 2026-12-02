import { ChevronDown, ChevronUp, Copy, Eye, EyeOff, GripVertical, MousePointer2, Pointer, Trash2 } from "lucide-react";
import { type ForwardedRef, forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FRAME_SANDBOX, frameDocument } from "../html";
import {
  type Order,
  type StyleProp,
  at,
  duplicate,
  editablePage,
  elementName,
  htmlLayers,
  isLeafText,
  isWholeDocument,
  parseHtml,
  placeNear,
  reorder,
  rgbToHex,
  serializeHtml,
  setHidden,
  setName,
  setStyle,
  setText,
  styleOf,
  textOf,
} from "../htmledit";
import { useFrameNetwork } from "./FrameNetwork";
import { FONTS, type Selection, type SvgEditorHandle } from "./SvgEditor";
import styles from "./SvgEditor.module.css";

interface Props {
  content: string;
  width: number;
  height: number;
  title: string;
  selected: string | null;
  onSelect: (selection: Selection | null) => void;
  onSave: (content: string, note: string, quiet?: boolean) => void;
}

const ORDERED: Record<Order, string> = { first: "Moved {} to the top", earlier: "Moved {} up", later: "Moved {} down", last: "Moved {} to the bottom" };
/** The editor's arrange keys (⌘[ ⌘]) in a page's terms: forward is later in the page, lower down. */
const ORDER_OF = { front: "last", forward: "later", backward: "earlier", back: "first" } as const;

/**
 * An HTML frame with its elements to pick and change: a click on the page (or in the layers list) selects an element,
 * a double-click edits its words in place, and Properties sets its colours, type and spacing. The page runs in its
 * sandboxed frame as it does everywhere. It opens in Preview, working as it will (links, menus, forms); Edit shows
 * Layers and Properties and makes clicks pick elements.
 */
export const HtmlEditor = forwardRef(function HtmlEditor({ content, width, height, title, selected, onSelect, onSave }: Props, ref: ForwardedRef<SvgEditorHandle>) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(0);
  /** Edit: clicks pick elements, and Layers shows. Preview, the default: the page works as it will, full width. */
  const [edit, setEdit] = useState(false);
  const [looks, setLooks] = useState<{ path: string; values: Record<string, string> } | null>(null);
  const cdns = useFrameNetwork();
  const doc = useMemo(() => parseHtml(content), [content]);
  const list = useMemo(() => htmlLayers(doc), [doc]);

  /**
   * The source the frame runs. A change already shown in the page (words, a colour) does not reload it, so it keeps its
   * scroll and its state; anything else (a removal, a move, an agent's change, an undo) does.
   */
  const [running, setRunning] = useState(content);
  const shownInPlace = useRef<string | null>(null);
  useEffect(() => {
    if (content === shownInPlace.current) return;
    shownInPlace.current = null;
    setRunning(content);
  }, [content]);
  const version = useRef(0);
  const page = useMemo(() => frameDocument(editablePage(running, ++version.current), cdns), [running, cdns]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setScale(Math.min((el.clientWidth - 32) / width, (el.clientHeight - 32) / height, 1));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, height]);

  const send = (message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ slate: 1, ...message }, "*");

  const nameOf = (path: string) => list.find((l) => l.path === path)?.name ?? "element";
  const selection = (path: string): Selection | null => {
    const el = at(doc, path);
    if (!el) return null;
    return { path, name: elementName(el), kind: el.localName.toLowerCase(), markup: el.outerHTML.slice(0, 4000) };
  };
  const select = (path: string | null) => onSelect(path ? selection(path) : null);
  // A frame changed elsewhere (an agent, an undo) tells the agent the selection again, or lets it go when it is gone.
  const told = useRef(content);
  useEffect(() => {
    if (told.current === content) return;
    told.current = content;
    if (selected) onSelect(at(doc, selected) ? selection(selected) : null);
  }, [content]);

  useEffect(() => {
    send({ type: "select", path: selected });
  }, [selected, page]);
  useEffect(() => {
    send({ type: "mode", edit });
  }, [edit, page]);

  // What the page says: a pick, words typed in place, how the selection looks, a key pressed in it.
  const handlers = useRef<(data: Record<string, unknown>) => void>(() => {});
  handlers.current = (m) => {
    if (m.type === "ready") {
      send({ type: "mode", edit });
      send({ type: "select", path: selected });
    } else if (m.type === "pick") select(typeof m.path === "string" ? m.path : null);
    else if (m.type === "looks" && typeof m.path === "string") setLooks({ path: m.path, values: m.looks as Record<string, string> });
    else if (m.type === "text" && typeof m.path === "string" && typeof m.text === "string") {
      const text = m.text;
      commit(m.path, (el) => void setText(el, text), `Changed the text of ${nameOf(m.path)} to “${text.slice(0, 40)}”`, true);
    } else if (m.type === "key") {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: String(m.key), code: String(m.code), metaKey: !!m.metaKey, ctrlKey: !!m.ctrlKey, shiftKey: !!m.shiftKey, altKey: !!m.altKey, bubbles: true, cancelable: true }));
    }
  };
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // Only the page on show now: one being replaced has paths that no longer match the source.
      if (e.source !== frame.current?.contentWindow || !e.data || e.data.slate !== 1 || e.data.v !== version.current) return;
      handlers.current(e.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  /** The source as last written here: edits made before the server answers build on each other. */
  const latest = useRef(content);
  useEffect(() => {
    latest.current = content;
  }, [content]);
  /**
   * Applies a change to the source and saves it. `inPlace`: the page already shows it, so it is not reloaded. A change
   * that moves the element returns its new path, and the selection follows.
   */
  const commit = (path: string, change: (el: Element) => string | void, note: string, inPlace = false, quiet = false) => {
    const fresh = parseHtml(latest.current);
    const el = at(fresh, path);
    if (!el) return;
    const moved = change(el);
    const before = latest.current;
    latest.current = serializeHtml(fresh, isWholeDocument(before));
    if (latest.current === before) return;
    if (inPlace) shownInPlace.current = latest.current;
    // Anything the page does not show yet runs at once, rather than when the server answers: its paths change now.
    else setRunning(latest.current);
    onSave(latest.current, note, quiet);
    if (typeof moved === "string" && moved !== path && path === selected) onSelect({ path: moved, name: elementName(el), kind: el.localName.toLowerCase(), markup: el.outerHTML.slice(0, 4000) });
  };
  const order = (path: string, to: Order) => commit(path, (el) => reorder(el, to), ORDERED[to].replace("{}", nameOf(path)));

  useImperativeHandle(ref, () => ({
    // A page flows: an element is not moved by pixels.
    nudge: () => {},
    remove: () => {
      if (!selected) return;
      commit(selected, (el) => el.remove(), `Removed ${nameOf(selected)}`);
      onSelect(null);
    },
    arrange: (to) => selected && order(selected, ORDER_OF[to]),
  }));

  // The layers list: drag a row onto another of the same parent to put it before or after; double-click to rename.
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
      (el) => {
        const other = at(el.ownerDocument, target);
        return other ? placeNear(el, other, above) : undefined;
      },
      `Moved ${nameOf(from)} ${above ? "above" : "below"} ${nameOf(target)}`,
    );
  };

  const el = selected ? at(doc, selected) : null;
  return (
    <div className={styles.editor} data-panel={edit || undefined} style={edit ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div ref={stage} className={styles.stage}>
        <div className={`${styles.modes} ${styles.modeSwitch}`} role="group" aria-label="The page">
          <button
            type="button"
            className={`btn ${styles.small}`}
            aria-pressed={!edit}
            title="Use the page as it will work: its links, menus and forms"
            onClick={() => {
              setEdit(false);
              select(null);
            }}
          >
            <Pointer size={13} strokeWidth={1.5} aria-hidden="true" /> Preview
          </button>
          <button type="button" className={`btn ${styles.small}`} aria-pressed={edit} title="Click elements to change them; double-click words to edit them" onClick={() => setEdit(true)}>
            <MousePointer2 size={13} strokeWidth={1.5} aria-hidden="true" /> Edit
          </button>
        </div>
        {scale > 0 && (
          <div className={styles.drawing} style={{ width: width * scale, height: height * scale, background: "#fff", boxShadow: "0 0 0 1px var(--border)" }}>
            <iframe
              ref={frame}
              title={title}
              sandbox={FRAME_SANDBOX}
              referrerPolicy="no-referrer"
              srcDoc={page}
              data-testid="html-page"
              data-mode={edit ? "edit" : "preview"}
              style={{ width, height, border: 0, display: "block", transform: `scale(${scale})`, transformOrigin: "0 0" }}
            />
          </div>
        )}
      </div>
      {edit && (
      <aside className={styles.panel} aria-label="Layers">
        <div className={styles.row}>
          <h3>Layers</h3>
          <span className={styles.grow} />
        </div>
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
                    if (name !== l.name) commit(l.path, (orig) => setName(orig, name), name ? `Renamed ${l.name} to ${name}` : `Cleared the name of ${l.name}`, false, true);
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
                onClick={() => commit(l.path, (orig) => setHidden(orig, !l.hidden), `${l.hidden ? "Showed" : "Hid"} ${l.name}`, false, true)}
              >
                {l.hidden ? <EyeOff size={13} strokeWidth={1.5} /> : <Eye size={13} strokeWidth={1.5} />}
              </button>
            </li>
          ))}
        </ul>
        {el && selected && (
          <ElementProperties
            key={`${selected}:${content.length}`}
            el={el}
            name={nameOf(selected)}
            looks={looks?.path === selected ? looks.values : null}
            onRename={() => setRenaming(selected)}
            onOrder={(to) => order(selected, to)}
            onPreview={(prop, value) => send({ type: "style", path: selected, prop, value })}
            onStyle={(prop, value, note) => commit(selected, (orig) => setStyle(orig, prop, value), note, true)}
            onText={(text) => {
              send({ type: "text", path: selected, text });
              commit(selected, (orig) => void setText(orig, text), `Changed the text of ${nameOf(selected)} to “${text.slice(0, 40)}”`, true);
            }}
            onDuplicate={() => commit(selected, (orig) => duplicate(orig), `Duplicated ${nameOf(selected)}`)}
            onRemove={() => {
              commit(selected, (orig) => orig.remove(), `Removed ${nameOf(selected)}`);
              onSelect(null);
            }}
          />
        )}
        {!selected && (
          <p className={styles.hint}>Click an element on the page, or a layer, to change it; double-click words to edit them in place. Drag a layer to move it in the page; double-click it to rename it.</p>
        )}
      </aside>
      )}
    </div>
  );
});

const LABELS: Record<StyleProp, string> = {
  color: "Text colour",
  "background-color": "Background",
  "font-family": "Font",
  "font-size": "Size",
  "font-weight": "Weight",
  "font-style": "Style",
  "text-align": "Align",
  padding: "Padding",
  margin: "Margin",
  "border-radius": "Radius",
  opacity: "Opacity",
};

/** The selected element's words, colours, type and spacing: shown in the page at once, saved a moment after the last change. */
function ElementProperties({
  el,
  name,
  looks,
  onRename,
  onOrder,
  onPreview,
  onStyle,
  onText,
  onDuplicate,
  onRemove,
}: {
  el: Element;
  name: string;
  looks: Record<string, string> | null;
  onRename: () => void;
  onOrder: (to: Order) => void;
  onPreview: (prop: StyleProp, value: string) => void;
  onStyle: (prop: StyleProp, value: string, note: string) => void;
  onText: (text: string) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => void) | null>(null);
  // A change still waiting is saved when the element is let go.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      pending.current?.();
    },
    [],
  );
  const set = (prop: StyleProp, value: string) => {
    onPreview(prop, value);
    if (timer.current) clearTimeout(timer.current);
    pending.current = () => {
      pending.current = null;
      onStyle(prop, value, `Changed the ${LABELS[prop].toLowerCase()} of ${name}`);
    };
    timer.current = setTimeout(() => pending.current?.(), 500);
  };
  const shown = (prop: StyleProp) => looks?.[prop] ?? "";
  const field = (prop: StyleProp, input: React.ReactNode) => (
    <label className={styles.prop}>
      <span>{LABELS[prop]}</span>
      {input}
    </label>
  );
  const text = (prop: StyleProp, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      className="input"
      aria-label={LABELS[prop]}
      defaultValue={styleOf(el, prop) ?? ""}
      placeholder={shown(prop)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onChange={(e) => set(prop, e.target.value)}
      {...extra}
    />
  );
  const colour = (prop: StyleProp) => {
    const own = styleOf(el, prop);
    const hex = rgbToHex(own) ?? rgbToHex(shown(prop));
    return field(
      prop,
      own && !rgbToHex(own) ? (
        text(prop)
      ) : (
        <>
          <input key={hex ?? "none"} type="color" aria-label={LABELS[prop]} defaultValue={hex ?? "#ffffff"} onChange={(e) => set(prop, e.target.value)} />
          <code title={own ? "Set here" : "From the page's styles"}>{(own ? (rgbToHex(own) ?? own) : hex) ?? "none"}</code>
        </>
      ),
    );
  };
  const words = isLeafText(el) ? textOf(el) : null;
  return (
    <section className={styles.props} aria-label="Properties">
      <h3>
        <button type="button" className={styles.nameButton} title="Rename" onClick={onRename}>
          {name}
        </button>
      </h3>
      <div className={styles.row} role="group" aria-label="Arrange">
        <span className={styles.rowLabel}>Order</span>
        <span className={styles.grow} />
        <button type="button" className={`btn ${styles.small}`} aria-label="Move up" title="Move up in the page (⌘[)" onClick={() => onOrder("earlier")}>
          <ChevronUp size={14} strokeWidth={1.5} />
        </button>
        <button type="button" className={`btn ${styles.small}`} aria-label="Move down" title="Move down in the page (⌘])" onClick={() => onOrder("later")}>
          <ChevronDown size={14} strokeWidth={1.5} />
        </button>
      </div>
      {words !== null && (
        <label className={styles.prop}>
          <span>Text</span>
          <input
            className="input"
            aria-label="Words"
            defaultValue={words}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={(e) => {
              if (e.target.value !== words) onText(e.target.value);
            }}
          />
        </label>
      )}
      <div className={styles.textProps} role="group" aria-label="Type">
        {field(
          "font-family",
          <>
            {text("font-family", { list: "slate-html-fonts", placeholder: shown("font-family").split(",")[0]?.replace(/"/g, "") ?? "" })}
            <datalist id="slate-html-fonts">
              {FONTS.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </>,
        )}
        {field("font-size", text("font-size"))}
        {field(
          "font-weight",
          <select className="input" aria-label={LABELS["font-weight"]} defaultValue={styleOf(el, "font-weight") ?? ""} onChange={(e) => set("font-weight", e.target.value)}>
            <option value="">{shown("font-weight") ? `page's (${shown("font-weight")})` : "page's"}</option>
            {["300", "400", "500", "600", "700", "800"].map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>,
        )}
        {field(
          "font-style",
          <select className="input" aria-label={LABELS["font-style"]} defaultValue={styleOf(el, "font-style") ?? ""} onChange={(e) => set("font-style", e.target.value)}>
            <option value="">page's</option>
            <option value="normal">normal</option>
            <option value="italic">italic</option>
          </select>,
        )}
        {field(
          "text-align",
          <select className="input" aria-label={LABELS["text-align"]} defaultValue={styleOf(el, "text-align") ?? ""} onChange={(e) => set("text-align", e.target.value)}>
            <option value="">page's</option>
            {["left", "center", "right", "justify"].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>,
        )}
      </div>
      {colour("color")}
      {colour("background-color")}
      {field("padding", text("padding"))}
      {field("margin", text("margin"))}
      {field("border-radius", text("border-radius"))}
      {field(
        "opacity",
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          aria-label={LABELS.opacity}
          defaultValue={Number(styleOf(el, "opacity") ?? (shown("opacity") || 1))}
          onChange={(e) => set("opacity", e.target.value === "1" ? "" : e.target.value)}
        />,
      )}
      <div className={styles.row}>
        <button type="button" className={`btn ${styles.small}`} onClick={onDuplicate} title="A copy right after it">
          <Copy size={14} strokeWidth={1.5} /> Duplicate
        </button>
        <span className={styles.grow} />
        <button type="button" className={`btn ${styles.small}`} onClick={onRemove} title="Remove this element (Delete)">
          <Trash2 size={14} strokeWidth={1.5} /> Remove
        </button>
      </div>
    </section>
  );
}
