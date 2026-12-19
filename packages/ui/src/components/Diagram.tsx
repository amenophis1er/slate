/**
 * A Mermaid diagram (drawn by ../mermaid) in a frame to pan and zoom: − / + / Fit / 100% / Expand, drag (or Shift + scroll)
 * to pan, Ctrl/⌘ + scroll or a pinch to zoom, a double-click to zoom in. Diagram or Code: the switch shows its source instead.
 * A node with a `click` line is a link: a click (not the end of a drag) goes to `onLink`. One bar holds it all: the
 * switch, the zoom controls, Copy (the source) and Download (the drawing, as SVG).
 */
import { Check, CircleAlert, CodeXml, Copy, Download, Maximize2, Minus, Plus, Workflow, X } from "lucide-react";
import { type MouseEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { nodeLabel } from "../architecture";
import { type Drawn, diagramError, drawDiagram } from "../mermaid";
import { useTheme } from "../theme";
import styles from "./Diagram.module.css";

const MIN = 0.1;
const MAX = 8;
const clamp = (s: number) => Math.min(MAX, Math.max(MIN, s));
/** Room around the drawing when fitted. */
const PAD = 16;
/** How far a press moves before it is a drag (and no longer a click). */
const SLOP = 4;
const STEP = 1.25;
const HINT = "Drag or scroll to pan (Shift + scroll sideways) · Ctrl/⌘ + scroll or pinch to zoom · double-click to zoom in";

type Mode = "diagram" | "code";
/** Follows a node's link; false when the browser should open it (an external URL). */
type OnLink = (href: string, title: string) => boolean;

/** A node's label as read, its line breaks (`<br/>` in the source) as spaces. */
function labelOf(a: Element): string {
  const copy = a.cloneNode(true) as Element;
  for (const br of copy.querySelectorAll("br")) br.replaceWith(" ");
  return nodeLabel(copy.textContent ?? "");
}

/** `light` draws it in the light palette whatever the theme: a diagram in a document keeps the document's colours. */
export function Diagram({ source, onLink, light = false }: { source: string; onLink: OnLink; light?: boolean }) {
  const theme = useTheme();
  const dark = theme.dark && !light;
  const [mode, setMode] = useState<Mode>("diagram");
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  /** Where the inline viewer puts its zoom controls: in the bar, beside the switch. */
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard?.writeText(source).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  const download = () => {
    if (!drawn) return;
    const url = URL.createObjectURL(new Blob([drawn.svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "diagram.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    let live = true;
    drawDiagram(source, dark).then(
      (d) => {
        if (!live) return;
        setDrawn(d);
        setError(null);
      },
      (e: unknown) => live && setError(diagramError(e)),
    );
    return () => {
      live = false;
    };
  }, [source, dark]);

  return (
    <div className={styles.diagram}>
      <div className={styles.bar}>
        <span className={styles.switch} role="group" aria-label="Show as">
          <button type="button" aria-pressed={mode === "diagram"} onClick={() => setMode("diagram")}>
            <Workflow size={16} strokeWidth={1.5} />
            Diagram
          </button>
          <button type="button" aria-pressed={mode === "code"} onClick={() => setMode("code")}>
            <CodeXml size={16} strokeWidth={1.5} />
            Code
          </button>
        </span>
        <span ref={setSlot} className={styles.slot} />
        <button type="button" className={`btn ${styles.tool}`} onClick={copy} title="Copy the diagram's source">
          {copied ? <Check size={16} strokeWidth={1.5} /> : <Copy size={16} strokeWidth={1.5} />}
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className={`btn ${styles.tool}`} onClick={download} disabled={!drawn || error !== null} title="Download the drawing as an SVG file">
          <Download size={16} strokeWidth={1.5} />
          SVG
        </button>
      </div>
      {mode === "code" ? (
        <Code source={source} />
      ) : error ? (
        <div className={styles.error} role="alert">
          <p className="caption">
            <CircleAlert size={16} strokeWidth={1.5} />
            Diagram did not render: {error}
          </p>
          <Code source={source} />
        </div>
      ) : (
        drawn && <Viewer drawn={drawn} onLink={onLink} onExpand={() => setExpanded(true)} toolsIn={slot} />
      )}
      {expanded && drawn && (
        <Expanded onClose={() => setExpanded(false)}>
          <Viewer
            drawn={drawn}
            tall
            onLink={(href, title) => {
              const followed = onLink(href, title);
              if (followed) setExpanded(false);
              return followed;
            }}
          />
        </Expanded>
      )}
    </div>
  );
}

function Code({ source }: { source: string }) {
  return (
    <pre className={`mono ${styles.code}`}>
      <code>{source}</code>
    </pre>
  );
}

/** The whole window for the diagram; Escape or the cross leaves. */
function Expanded({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  // The viewer is made once the dialog is open, so it is fitted to the window's size.
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    setOpen(true);
  }, []);
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-label="Diagram"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        // Escape is the dialog's: not the app's (closing the drawer or the files panel behind it).
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <button type="button" className={`btn btn-ghost ${styles.close}`} onClick={onClose} aria-label="Close diagram" title="Close (Esc)">
        <X size={16} strokeWidth={1.5} />
      </button>
      {open && children}
    </dialog>
  );
}

/** The drawing in its frame, to pan and zoom. */
/** `toolsIn`: an element of the diagram's bar that takes the zoom controls; without it they are a row of the viewer's own. */
function Viewer({ drawn, tall, onExpand, onLink, toolsIn }: { drawn: Drawn; tall?: boolean; onExpand?: () => void; onLink: OnLink; toolsIn?: HTMLElement | null }) {
  const frame = useRef<HTMLDivElement>(null);
  const svgBox = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [height, setHeight] = useState(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  /** Set at the end of a drag, so the click that follows it opens nothing. */
  const dragged = useRef(false);
  /** Whether it was panned or zoomed; until then it stays fitted as its frame changes size. */
  const moved = useRef(false);

  /** The whole drawing in the frame: never enlarged inline, up to twice its size in the expanded window. */
  const fit = useCallback(() => {
    const f = frame.current;
    if (!f) return;
    moved.current = false;
    const w = f.clientWidth;
    const h = f.clientHeight;
    if (!w || !h) return;
    const s = clamp(Math.min((w - 2 * PAD) / drawn.width, (h - 2 * PAD) / drawn.height, tall ? 2 : 1));
    setView({ s, x: (w - drawn.width * s) / 2, y: (h - drawn.height * s) / 2 });
  }, [drawn, tall]);

  /** Inline, the frame is as tall as the drawing fitted to its width, at most 70% of the window. */
  const size = useCallback(() => {
    const f = frame.current;
    if (!f || tall) return;
    const w = f.clientWidth || 600;
    const s = Math.min(1, (w - 2 * PAD) / drawn.width);
    // The frame's own border is outside the room the drawing is fitted to.
    const border = f.offsetHeight - f.clientHeight;
    setHeight(Math.ceil(Math.max(120, Math.min(window.innerHeight * 0.7, drawn.height * s + 2 * PAD + border))));
  }, [drawn, tall]);

  useLayoutEffect(size, [size]);
  useLayoutEffect(() => {
    if (!moved.current) fit();
  }, [fit, height]);
  useEffect(() => {
    const f = frame.current;
    if (!f || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      size();
      if (!moved.current) fit();
    });
    ro.observe(f);
    return () => ro.disconnect();
  }, [fit, size]);

  // Linked nodes read by their label rather than their URL.
  useEffect(() => {
    for (const a of svgBox.current?.querySelectorAll("a") ?? []) a.setAttribute("aria-label", labelOf(a));
  }, [drawn.svg]);

  /** Zoomed by `k`, the point (x, y) of the frame staying where it is. */
  const zoomAt = useCallback((k: number, x?: number, y?: number) => {
    const f = frame.current;
    if (!f) return;
    moved.current = true;
    const v = viewRef.current;
    const px = x ?? f.clientWidth / 2;
    const py = y ?? f.clientHeight / 2;
    const s = clamp(v.s * k);
    const r = s / v.s;
    setView({ s, x: px - (px - v.x) * r, y: py - (py - v.y) * r });
  }, []);

  const actual = () => {
    const f = frame.current;
    if (!f) return;
    moved.current = true;
    const at = (room: number, natural: number) => (room >= natural + 2 * PAD ? (room - natural) / 2 : PAD);
    setView({ s: 1, x: at(f.clientWidth, drawn.width), y: at(f.clientHeight, drawn.height) });
  };

  // Ctrl/⌘ + scroll (a trackpad's pinch is one) zooms. Shift + scroll or a sideways swipe pans sideways. A plain scroll pans
  // up and down while the drawing has more to show that way, then hands over to the page, so the page never gets stuck.
  useEffect(() => {
    const f = frame.current;
    if (!f) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = f.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : 1;
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways) {
        const dx = (e.shiftKey ? e.deltaX || e.deltaY : e.deltaX) * unit;
        if (!dx) return;
        e.preventDefault();
        moved.current = true;
        setView((v) => ({ ...v, x: v.x - dx }));
        return;
      }
      const dy = e.deltaY * unit;
      const v = viewRef.current;
      const h = f.clientHeight;
      const tall = (drawnRef.current?.height ?? 0) * v.s;
      // Room left to pan: the drawing's bottom below the frame's (scrolling down), its top above the frame's (scrolling up).
      const room = dy > 0 ? v.y + tall - (h - PAD) : PAD - v.y;
      if (!dy || room <= 0) return;
      e.preventDefault();
      moved.current = true;
      const step = dy > 0 ? Math.min(dy, room) : Math.max(dy, -room);
      setView((w) => ({ ...w, y: w.y - step }));
    };
    f.addEventListener("wheel", wheel, { passive: false });
    return () => f.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // The pointer is captured only once a press becomes a drag: a plain click stays on the node it hit.
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const at = local(e);
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 1) {
      press.current = at;
      dragging.current = false;
    } else if (pointers.current.size === 2) {
      dragging.current = true;
      for (const id of pointers.current.keys()) frame.current?.setPointerCapture(id);
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: viewRef.current.s };
    }
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const now = local(e);
    if (!dragging.current) {
      const from = press.current ?? was;
      if (Math.hypot(now.x - from.x, now.y - from.y) < SLOP) return;
      dragging.current = true;
      frame.current?.setPointerCapture(e.pointerId);
    }
    pointers.current.set(e.pointerId, now);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current.d > 0) zoomAt(clamp(pinch.current.s * (d / pinch.current.d)) / viewRef.current.s, (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    moved.current = true;
    setView((v) => ({ ...v, x: v.x + now.x - was.x, y: v.y + now.y - was.y }));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) {
      if (dragging.current) {
        dragged.current = true;
        setTimeout(() => (dragged.current = false), 0);
      }
      dragging.current = false;
      press.current = null;
    }
  };

  // A linked node opens through `onLink` instead of navigating; nothing opens at the end of a drag.
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest("a");
    if (dragged.current) {
      e.preventDefault();
      return;
    }
    if (!a || !e.currentTarget.contains(a)) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? a.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (href && !onLink(href, labelOf(a))) window.open(href, "_blank", "noopener");
  };

  const inBar = toolsIn !== undefined;
  const tools = (
    <>
      <button type="button" className={`btn ${styles.tool}`} onClick={() => zoomAt(1 / STEP)} aria-label="Zoom out" title="Zoom out">
        <Minus size={16} strokeWidth={1.5} />
      </button>
      <button type="button" className={`btn ${styles.tool}`} onClick={() => zoomAt(STEP)} aria-label="Zoom in" title="Zoom in">
        <Plus size={16} strokeWidth={1.5} />
      </button>
      <button type="button" className={`btn ${styles.tool}`} onClick={fit} title="The whole diagram in the frame">
        Fit
      </button>
      <button type="button" className={`btn ${styles.tool}`} onClick={actual} title="Actual size">
        100%
      </button>
      {onExpand && (
        <button type="button" className={`btn ${styles.tool}`} onClick={onExpand} title="The whole window for the diagram">
          <Maximize2 size={16} strokeWidth={1.5} />
          Expand
        </button>
      )}
      {/* In the bar there is no room for the hint: it is the zoom figure's tooltip there. */}
      {!inBar && <span className={`caption ${styles.hint}`}>{HINT}</span>}
      <span className={`caption ${styles.zoom}`} role="status" aria-label="Zoom" title={inBar ? HINT : undefined}>
        {Math.round(view.s * 100)}%
      </span>
    </>
  );

  return (
    <div className={`${styles.view} ${tall ? styles.tall : ""}`}>
      {inBar ? toolsIn && createPortal(tools, toolsIn) : <div className={styles.tools}>{tools}</div>}
      <div
        ref={frame}
        className={styles.frame}
        style={height ? { height } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={click}
        onDragStart={(e) => e.preventDefault()}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("a")) return;
          const p = local(e);
          zoomAt(1.6, p.x, p.y);
        }}
      >
        {/* Mermaid's SVG, drawn strict: no script or handler of its own. */}
        <div
          ref={svgBox}
          className={styles.svg}
          data-diagram=""
          style={{ width: drawn.width, height: drawn.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}
          dangerouslySetInnerHTML={{ __html: drawn.svg }}
        />
      </div>
    </div>
  );
}
