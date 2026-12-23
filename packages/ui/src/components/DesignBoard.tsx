import { ArrowLeft, Check, ChevronLeft, ChevronRight, Columns2, Copy, Download, ExternalLink, GitBranch, Maximize2, Redo2, Star, Undo2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Design, DesignFrame, DesignOp } from "../api";
import { downloadHtml, downloadPng, downloadSvg, framePage, sectionsOf } from "../design";
import { FRAME_SANDBOX, frameDocument } from "../html";
import { useFrameNetwork } from "./FrameNetwork";
import styles from "./DesignBoard.module.css";
import { HtmlEditor } from "./HtmlEditor";
import { type Selection, SvgEditor, type SvgEditorHandle } from "./SvgEditor";

/** Thumbnail heights, from far to close. */
const ZOOMS = [140, 220, 320];

/**
 * One frame, drawn at its own size in a sandboxed frame and scaled to fit its box. Thumbnails take no input; the
 * focused frame does, so a page's buttons work.
 */
export function FrameView({ frame, content, interactive = false, title }: { frame: DesignFrame; content: string; interactive?: boolean; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // An SVG is drawn as large as its box allows; an HTML page no larger than its own size, where its text would blur.
    const most = frame.kind === "html" ? 1 : 8;
    const fit = () => setScale(Math.min(el.clientWidth / frame.width, el.clientHeight / frame.height, most));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [frame.width, frame.height, frame.kind]);
  const cdns = useFrameNetwork();
  const doc = useMemo(() => frameDocument(framePage(frame.kind, content), cdns), [frame.kind, content, cdns]);
  return (
    <div ref={box} className={styles.fit}>
      {scale > 0 && (
        <div className={styles.scaled} style={{ width: frame.width * scale, height: frame.height * scale }}>
          <iframe
            className={styles.frame}
            title={title}
            sandbox={FRAME_SANDBOX}
            referrerPolicy="no-referrer"
            srcDoc={doc}
            tabIndex={interactive ? 0 : -1}
            style={{ width: frame.width, height: frame.height, transform: `scale(${scale})`, pointerEvents: interactive ? "auto" : "none" }}
          />
        </div>
      )}
    </div>
  );
}

interface Props {
  design: Design;
  /** An earlier revision: shown, not changed. */
  readOnly: boolean;
  /** The frame open on its own (its id), or null for the board. */
  focus: string | null;
  onFocus: (frame: string | null) => void;
  onOps: (ops: DesignOp[]) => void;
  /** Inlines an SVG's web fonts, for a PNG that draws with them. */
  fonts?: ((svg: string) => Promise<string>) | undefined;
  /** With an earlier revision on show: the open frame as it is now, to show beside it. */
  now?: { frame: DesignFrame; revision: number; revisionShown: number } | undefined;
  /** The shape selected in the focused frame, for agents asked about "this". */
  onSelection: (selection: Selection | null) => void;
  /** Where an HTML frame opens as a page of its own (an earlier iteration of it given from 1). */
  pageUrl?: ((frame: DesignFrame, iteration: number | null) => string) | undefined;
}

/**
 * A design: a board of frames in titled sections (rounds), each frame captioned above and all of a section at one
 * height, at a size to choose. A frame opens on its own, where its earlier iterations step with ← and →, one can be kept or branched into a
 * variant, compared with the current one, chosen, and downloaded.
 */
export function DesignBoard({ design, readOnly, focus, now, fonts, pageUrl, onFocus, onOps, onSelection }: Props) {
  const [zoom, setZoom] = useState(1);
  const sections = useMemo(() => sectionsOf(design), [design]);
  const current = focus ? design.frames.find((f) => f.id === focus) : undefined;
  if (current) return <FocusView key={current.id} frame={current} design={design} readOnly={readOnly} now={now} fonts={fonts} pageUrl={pageUrl} onFocus={onFocus} onOps={onOps} onSelection={onSelection} />;

  const names = new Map(design.frames.map((f) => [f.id, f.name]));
  const height = ZOOMS[zoom]!;
  return (
    <div className={styles.board}>
      <div className={styles.boardBar}>
        {design.note ? <p className={styles.boardNote}>{design.note}</p> : <span className={styles.count}>{design.frames.length === 1 ? "1 frame" : `${design.frames.length} frames`}</span>}
        <span className={styles.grow} />
        <div className={styles.segmented} role="radiogroup" aria-label="Size">
          {["S", "M", "L"].map((label, i) => (
            <button key={label} type="button" role="radio" aria-checked={zoom === i} onClick={() => setZoom(i)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {design.frames.length === 0 ? (
        <p className={styles.empty}>No frames yet. Ask an agent: “add three logo ideas to this design”, or edit it as text.</p>
      ) : (
        <div className={styles.sections}>
          {sections.map((section) => (
            <section key={section.name ?? ""} className={styles.section} aria-label={section.name ?? "Frames"}>
              {section.name && (
                <header className={styles.sectionHead}>
                  <h2>{section.name}</h2>
                  {section.note && <p>{section.note}</p>}
                </header>
              )}
              <div className={styles.tiles}>
                {section.frames.map((f) => {
                  const width = Math.min(640, Math.max(96, (height * f.width) / f.height));
                  const parent = f.parent ? names.get(f.parent) : undefined;
                  return (
                    <figure key={f.id} className={styles.tile} style={{ width }} data-frame={f.id} data-chosen={f.chosen || undefined}>
                      <figcaption className={styles.caption}>
                        <span className={styles.captionName} title={parent ? `${f.name}: variant of ${parent}` : f.name}>
                          {f.chosen && <Star size={12} strokeWidth={2} className={styles.star} aria-label="Chosen" />}
                          {f.name}
                        </span>
                        <span className={styles.captionTools}>
                          <button type="button" className={styles.icon} aria-label={`Open ${f.name}`} title="Open on its own" onClick={() => onFocus(f.id)}>
                            <Maximize2 size={13} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            className={styles.icon}
                            aria-label={`Download ${f.name}`}
                            title={f.kind === "svg" ? "Download as SVG" : "Download as HTML"}
                            onClick={() => (f.kind === "svg" ? downloadSvg(f, f.content) : downloadHtml(f, f.content))}
                          >
                            <Download size={13} strokeWidth={1.5} />
                          </button>
                        </span>
                      </figcaption>
                      <button type="button" className={styles.thumb} style={{ height }} onClick={() => onFocus(f.id)} aria-label={`${f.name}, open on its own`}>
                        <FrameView frame={f} content={f.content} title={f.name} />
                      </button>
                      {f.note && <p className={styles.tileNote}>{f.note}</p>}
                    </figure>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** An edit to undo or redo: the content to go back to, and what the edit did. */
interface Step {
  content: string;
  change: string;
  quiet?: boolean | undefined;
}

/** One frame on its own: its iterations, its family, and what can be done with it. */
function FocusView({
  frame,
  design,
  readOnly,
  now,
  fonts,
  pageUrl,
  onFocus,
  onOps,
  onSelection,
}: {
  frame: DesignFrame;
  pageUrl?: Props["pageUrl"];
  design: Design;
  readOnly: boolean;
  now?: Props["now"];
  fonts?: Props["fonts"];
  onFocus: (frame: string | null) => void;
  onOps: (ops: DesignOp[]) => void;
  onSelection: (selection: Selection | null) => void;
}) {
  /** The iteration on show, from 1 (the oldest kept); null is the current content. */
  const [at, setAt] = useState<number | null>(null);
  const [compare, setCompare] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = frame.iterations.length + 1;
  const shownIndex = at ?? total;
  const content = at === null ? frame.content : (frame.iterations[at - 1]?.content ?? frame.content);
  const iterationNote = at === null ? frame.change : frame.iterations[at - 1]?.note;
  // A new iteration from an agent lands as the current one: show it.
  const latest = useRef(frame.content);
  useEffect(() => {
    if (latest.current !== frame.content) setAt(null);
    latest.current = frame.content;
  }, [frame.content]);

  /** The selected shape or element (its path), in the frame's current iteration, which is edited in place. */
  const [selected, setSelected] = useState<string | null>(null);
  const editable = at === null && !readOnly;
  const editor = useRef<SvgEditorHandle>(null);
  const select = (s: Selection | null) => {
    setSelected(s?.path ?? null);
    onSelection(s);
  };
  /**
   * Undo and redo of the edits made here, in this visit: each step is the content before it and what it did. Undoing
   * writes the earlier content back (a new iteration, so nothing is lost); a change from elsewhere (an agent) ends both.
   */
  const steps = useRef<{ undo: Step[]; redo: Step[] }>({ undo: [], redo: [] });
  const { undo, redo } = steps.current;
  /** Draws the buttons again: the steps are read by keys that may come before the last one's change is drawn. */
  const [, redraw] = useState(0);
  /** The frame's content as last written here or shown. */
  const ours = useRef(frame.content);
  useEffect(() => {
    if (frame.content === ours.current) return;
    ours.current = frame.content;
    steps.current = { undo: [], redo: [] };
    redraw((n) => n + 1);
  }, [frame.content]);
  const write = (content: string, change: string, quiet?: boolean) => {
    ours.current = content;
    redraw((n) => n + 1);
    onOps([quiet ? { op: "update_frame", frame: frame.id, content, quiet: true } : { op: "update_frame", frame: frame.id, content, change }]);
  };
  const save = (content: string, change: string, quiet?: boolean) => {
    steps.current.undo.push({ content: ours.current, change, quiet });
    steps.current.redo = [];
    write(content, change, quiet);
  };
  const back = () => {
    const last = steps.current.undo.pop();
    if (!last) return;
    steps.current.redo.push({ ...last, content: ours.current });
    write(last.content, `Undid: ${last.change}`, last.quiet);
  };
  const forward = () => {
    const last = steps.current.redo.pop();
    if (!last) return;
    steps.current.undo.push({ ...last, content: ours.current });
    write(last.content, `Redid: ${last.change}`, last.quiet);
  };

  // Stepping to another iteration leaves the selection, which belongs to the current one.
  useEffect(() => {
    if (!editable && selected) select(null);
  }, [editable]);
  useEffect(() => () => onSelection(null), []);

  const step = (by: number) => {
    const next = Math.min(total, Math.max(1, shownIndex + by));
    setAt(next === total ? null : next);
  };
  // Esc steps back to the board, ← and → through the iterations; before the page's own keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // ⌘Z / Ctrl+Z undoes an edit made here, ⇧⌘Z / Ctrl+Y redoes it; in a field they are the field's.
      const field = e.target as HTMLElement | null;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && editable && !(field && ["INPUT", "TEXTAREA"].includes(field.tagName) && (field as HTMLInputElement).type !== "color" && (field as HTMLInputElement).type !== "range")) {
        const key = e.key.toLowerCase();
        // ⌘] / ⌘[ bring the selected shape forward or back a step, with ⇧ to the front or the back.
        if ((e.code === "BracketRight" || e.code === "BracketLeft") && selected) {
          editor.current?.arrange(e.code === "BracketRight" ? (e.shiftKey ? "front" : "forward") : e.shiftKey ? "back" : "backward");
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (key === "z" && !e.shiftKey) back();
        else if ((key === "z" && e.shiftKey) || key === "y") forward();
        else return;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      const nudge = e.shiftKey ? 10 : 1;
      if (selected && editable) {
        // With a shape selected, the keys are its: Esc lets go of it, the arrows nudge it, Delete removes it.
        if (e.key === "Escape") select(null);
        else if (e.key === "ArrowLeft") editor.current?.nudge(-nudge, 0);
        else if (e.key === "ArrowRight") editor.current?.nudge(nudge, 0);
        else if (e.key === "ArrowUp") editor.current?.nudge(0, -nudge);
        else if (e.key === "ArrowDown") editor.current?.nudge(0, nudge);
        else if (e.key === "Delete" || e.key === "Backspace") editor.current?.remove();
        else return;
      } else if (e.key === "Escape") onFocus(null);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const parent = frame.parent ? design.frames.find((f) => f.id === frame.parent) : undefined;
  const variants = design.frames.filter((f) => f.parent === frame.id);
  const download = (kind: "svg" | "png" | "html") => {
    setError(null);
    if (kind === "svg") downloadSvg(frame, content);
    else if (kind === "html") downloadHtml(frame, content);
    else downloadPng(frame, content, fonts).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <div className={styles.focus}>
      <div className={styles.focusBar}>
        <button type="button" className={`btn ${styles.tool}`} onClick={() => onFocus(null)} title="Back to the board (Esc)">
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /> Board
        </button>
        <h2 className={styles.focusName}>
          {frame.chosen && <Star size={14} strokeWidth={2} className={styles.star} aria-label="Chosen" />}
          {frame.name}
        </h2>
        <span className={styles.size}>
          {frame.width} × {frame.height}
        </span>
        <div className={styles.iterations} role="group" aria-label="Iterations">
          <button type="button" className="btn btn-ghost" aria-label="Earlier iteration" title="Earlier (←)" disabled={shownIndex <= 1} onClick={() => step(-1)}>
            <ChevronLeft size={16} strokeWidth={1.5} />
          </button>
          <span className={styles.iterationLabel} aria-live="polite">
            Iteration {shownIndex} of {total}
            {at === null ? " · current" : ""}
          </span>
          <button type="button" className="btn btn-ghost" aria-label="Later iteration" title="Later (→)" disabled={at === null} onClick={() => step(1)}>
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
        </div>
        {editable && (
          <div className={styles.iterations} role="group" aria-label="Undo">
            <button type="button" className="btn btn-ghost" aria-label="Undo" title={undo.length ? `Undo: ${undo.at(-1)!.change} (⌘Z)` : "Nothing to undo"} disabled={undo.length === 0} onClick={back}>
              <Undo2 size={16} strokeWidth={1.5} />
            </button>
            <button type="button" className="btn btn-ghost" aria-label="Redo" title={redo.length ? `Redo: ${redo.at(-1)!.change} (⇧⌘Z)` : "Nothing to redo"} disabled={redo.length === 0} onClick={forward}>
              <Redo2 size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
        <span className={styles.grow} />
        {!readOnly && at !== null && (
          <>
            <button type="button" className={`btn ${styles.tool}`} aria-pressed={compare} onClick={() => setCompare(!compare)}>
              <Columns2 size={14} strokeWidth={1.5} aria-hidden="true" /> Compare
            </button>
            <button
              type="button"
              className={`btn btn-primary ${styles.tool}`}
              onClick={() => {
                // An edit like the others, undone with them.
                steps.current.undo.push({ content: ours.current, change: `Kept iteration ${at}` });
                steps.current.redo = [];
                ours.current = content;
                onOps([{ op: "restore_iteration", frame: frame.id, iteration: at }]);
                setAt(null);
                setCompare(false);
              }}
            >
              Keep this one
            </button>
          </>
        )}
        {!readOnly && (
          <button type="button" className={`btn ${styles.tool}`} title="A variant of this frame, beside it on the board" onClick={() => onOps([{ op: "duplicate_frame", frame: frame.id, ...(at !== null ? { iteration: at } : {}) }])}>
            <GitBranch size={14} strokeWidth={1.5} aria-hidden="true" /> Branch
          </button>
        )}
        {!readOnly && (
          <button type="button" className={`btn ${styles.tool}`} aria-pressed={frame.chosen} onClick={() => onOps([{ op: "choose_frame", frame: frame.id, chosen: !frame.chosen }])}>
            <Star size={14} strokeWidth={1.5} aria-hidden="true" /> {frame.chosen ? "Chosen" : "Choose"}
          </button>
        )}
        {frame.kind === "svg" ? (
          <>
            <button type="button" className={`btn ${styles.tool}`} onClick={() => download("svg")} title="Download as an SVG file">
              <Download size={14} strokeWidth={1.5} aria-hidden="true" /> SVG
            </button>
            <button type="button" className={`btn ${styles.tool}`} onClick={() => download("png")} title="Download as a PNG, at twice its size">
              <Download size={14} strokeWidth={1.5} aria-hidden="true" /> PNG
            </button>
          </>
        ) : (
          <>
            {pageUrl && (
              <a className={`btn ${styles.tool}`} href={pageUrl(frame, at)} target="_blank" rel="noopener noreferrer" title="Open this page full size in a tab of its own">
                <ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" /> Open
              </a>
            )}
            <button
              type="button"
              className={`btn ${styles.tool}`}
              title="Copy the page's code: one HTML file, its styles and scripts inline"
              onClick={() => {
                void navigator.clipboard.writeText(content).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? <Check size={14} strokeWidth={1.5} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.5} aria-hidden="true" />} {copied ? "Copied" : "Copy code"}
            </button>
            <button type="button" className={`btn ${styles.tool}`} onClick={() => download("html")} title="Download this page as one HTML file that works anywhere">
              <Download size={14} strokeWidth={1.5} aria-hidden="true" /> Download page
            </button>
          </>
        )}
      </div>
      {(error || iterationNote || parent || variants.length > 0 || frame.note) && (
        <div className={styles.lineage}>
          {error && (
            <span className={styles.error} role="alert">
              {error}
              <button type="button" className="btn btn-ghost" aria-label="Dismiss" onClick={() => setError(null)}>
                <X size={14} strokeWidth={1.5} />
              </button>
            </span>
          )}
          {iterationNote && <span>Iteration {shownIndex}: {iterationNote}</span>}
          {!iterationNote && frame.note && <span>{frame.note}</span>}
          {parent && (
            <span>
              Variant of{" "}
              <button type="button" className={styles.link} onClick={() => onFocus(parent.id)}>
                {parent.name}
              </button>
            </span>
          )}
          {variants.length > 0 && (
            <span>
              Variants:{" "}
              {variants.map((v, i) => (
                <span key={v.id}>
                  {i > 0 && ", "}
                  <button type="button" className={styles.link} onClick={() => onFocus(v.id)}>
                    {v.name}
                  </button>
                </span>
              ))}
            </span>
          )}
        </div>
      )}
      <div className={styles.stage} data-compare={(compare && at !== null) || !!now || undefined}>
        {now && (
          <figure className={styles.side}>
            <FrameView frame={now.frame} content={now.frame.content} interactive title={`${frame.name}, now`} />
            <figcaption>Now, revision {now.revision}</figcaption>
          </figure>
        )}
        {!now && compare && at !== null && (
          <figure className={styles.side}>
            <FrameView frame={frame} content={frame.content} interactive title={`${frame.name}, current`} />
            <figcaption>Current, iteration {total}</figcaption>
          </figure>
        )}
        {editable && frame.kind === "html" ? (
          <HtmlEditor ref={editor} content={frame.content} width={frame.width} height={frame.height} title={frame.name} selected={selected} onSelect={select} onSave={save} />
        ) : editable ? (
          <SvgEditor
            ref={editor}
            content={frame.content}
            width={frame.width}
            height={frame.height}
            selected={selected}
            onSelect={select}
            onSave={save}
          />
        ) : (
          <figure className={styles.side}>
            <FrameView frame={frame} content={content} interactive title={frame.name} />
            {now ? (
              <figcaption>
                Revision {now.revisionShown}
                {at !== null ? `, iteration ${at}` : ""}
              </figcaption>
            ) : (
              compare && at !== null && <figcaption>Iteration {at}</figcaption>
            )}
          </figure>
        )}
      </div>
      <div className={styles.strip} role="list" aria-label="Frames">
        {design.frames.map((f) => (
          <button key={f.id} type="button" role="listitem" className={styles.stripItem} aria-current={f.id === frame.id || undefined} title={f.name} onClick={() => onFocus(f.id)}>
            <FrameView frame={f} content={f.content} title={`${f.name}, thumbnail`} />
          </button>
        ))}
      </div>
    </div>
  );
}
