import { tickIn } from "@slate/core/ticks";
import { AppWindow, ArrowLeft, Check, Copy, Download, ExternalLink, FileText, FolderInput, Globe, History as HistoryIcon, LayoutGrid, type LucideIcon, Package, Pencil, Plus, Printer, Search, Shapes, Table2, Trash2, X } from "lucide-react";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button, IconButton, Inspector, PageSurface, ResourceHeader } from "../vendor/strata";
import { useDismiss } from "./Popover";
import { type Artifact, type ArtifactRevision, type ArtifactSummary, type DesignOp, type Ref, type SheetOp, ApiError, api } from "../api";
import { diffCounts, diffLines, foldDiff } from "../diff";
import { DesignChanges } from "./DesignChanges";
import { FrameNetwork } from "./FrameNetwork";
import { SiteView } from "./SiteView";
import { wording } from "../canvas";
import { toggleTask } from "../doc";
import { since } from "../home";
import { useKeys } from "../keys";
import { wordsOf } from "../notice";
import { keys, useArtifact, useArtifactAt, useArtifactRevisions, useItemArtifacts } from "../queries";
import { framesChosen, framesWritten, newestEdits, opsMade, readDesign, sameFrames, save as saveFile, withFrames } from "../design";
import { became, eitherRevision, useGoneSaves, useSaves } from "../saves";
import { readSheet, toTsv, withOps } from "../sheet";
import { useUnsaved } from "../settled";
import { sameText } from "../stored";
import styles from "./Artifacts.module.css";
import { Loading } from "./Trouble";
import { type Action, ActionMenu } from "./ActionMenu";
import { KitDownload } from "./KitDownload";
import { MoveArtifact } from "./MoveArtifact";
import { navigate } from "../url";
import { DesignBoard } from "./DesignBoard";
import { HtmlEditor } from "./HtmlEditor";
import { HtmlFrame } from "./HtmlFrame";
import { ItemKey } from "./ItemKey";
import { SheetGrid } from "./SheetGrid";

/** Excalidraw is large, so it is fetched when a canvas is first opened. */
const CanvasBoard = lazy(() => import("./CanvasBoard"));
/** Likewise the document renderer, with its highlighter. */
const ArtifactDoc = lazy(() => import("./ArtifactDoc"));

const KIND: Record<ArtifactSummary["kind"], string> = { markdown: "Markdown", sheet: "Sheet", html: "Web page", canvas: "Canvas", design: "Design", site: "Site" };
/** The same, in a sentence. */
const A_KIND: Record<ArtifactSummary["kind"], string> = { markdown: "a document", sheet: "a sheet", html: "a web page", canvas: "a canvas", design: "a design", site: "a site" };
const ICON: Record<ArtifactSummary["kind"], LucideIcon> = { markdown: FileText, sheet: Table2, html: AppWindow, canvas: Shapes, design: LayoutGrid, site: Globe };
/** What Copy copies, by kind. */
/** What Download gives, to send to someone without slate. A site has its own, as a zip. */
const DOWNLOAD: Record<string, string> = {
  design: "The whole board as one page, every frame as a tile, to show to someone",
  sheet: "One HTML page with the table",
  html: "The page as an HTML file",
  markdown: "The document as a Markdown file",
  canvas: "The drawing as an Excalidraw file",
};
const COPY: Record<ArtifactSummary["kind"], string> = { markdown: "Copy markdown", sheet: "Copy table", html: "Copy HTML", canvas: "Copy JSON", design: "Copy JSON", site: "Copy JSON" };
const by = (a: Pick<ArtifactSummary, "author">) => (a.author === "user" ? "you" : "an agent");
const lines = (n: number) => (n === 1 ? "1 line" : `${n} lines`);

/** Whether `ref` (the URL's `artifact`) names the artifact: its key, in any case, or its id. */
export const names = (a: ArtifactSummary, ref: string) => a.id === ref || a.key?.toLowerCase() === ref.toLowerCase();

/** What a new artifact starts as, by kind. */
const STARTERS: Record<ArtifactSummary["kind"], { title: string; content: string; label: string }> = {
  markdown: { label: "Document", title: "Untitled document", content: "# Untitled document\n\n" },
  sheet: { label: "Sheet", title: "Untitled sheet", content: JSON.stringify({ columns: ["Name", { name: "Done", type: "checkbox" }, "Notes"], rows: [[null, false, null]] }) },
  canvas: { label: "Drawing", title: "Untitled drawing", content: JSON.stringify({ elements: [] }) },
  design: { label: "Design", title: "Untitled design", content: JSON.stringify({ frames: [] }) },
  site: {
    label: "Site",
    title: "Untitled site",
    content: JSON.stringify({
      entry: "index.html",
      files: {
        "index.html": '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<link rel="stylesheet" href="style.css">\n<title>Untitled site</title>\n</head>\n<body>\n<h1>Untitled site</h1>\n<p>A site of several files. <a href="about.html">About</a></p>\n<script type="module" src="app.js"></script>\n</body>\n</html>\n',
        "about.html": '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<link rel="stylesheet" href="style.css">\n<title>About</title>\n</head>\n<body>\n<h1>About</h1>\n<p><a href="index.html">Home</a></p>\n</body>\n</html>\n',
        "style.css": "body { font: 16px/1.5 system-ui, sans-serif; margin: 32px; color: #1d1d1f; background: #fff; }\n",
        "app.js": 'document.querySelector("h1").title = "Loaded from app.js";\n',
      },
    }),
  },
  html: {
    label: "Web page",
    title: "Untitled page",
    content: '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<style>\n  body { font: 16px/1.5 system-ui, sans-serif; margin: 32px; color: #18202b; background: #fff; }\n</style>\n</head>\n<body>\n<h1>Untitled page</h1>\n<p>Inline CSS and JavaScript only: the page has no network.</p>\n</body>\n</html>\n',
  },
};
/** Artifacts the user just made from text: they open ready to be written. */
const editOnOpen = new Set<string>();

/** Makes an artifact of `kind` in the project, by the user, and returns it; a document or a page opens in Edit. */
export async function newArtifact(qc: QueryClient, projectId: string, kind: ArtifactSummary["kind"]): Promise<Artifact> {
  const start = STARTERS[kind];
  const made = await api.createArtifact(projectId, { kind, title: start.title, content: start.content });
  if (kind === "markdown" || kind === "html") editOnOpen.add(made.id);
  // In the list before it is opened: a page that does not find what it opens goes back to the list.
  qc.setQueryData<ArtifactSummary[]>(keys.artifacts(projectId), (list) => [made, ...(list ?? []).filter((a) => a.id !== made.id)]);
  return made;
}
export const NEW_KINDS = (Object.keys(STARTERS) as ArtifactSummary["kind"][]).map((kind) => ({ kind, label: STARTERS[kind].label }));

interface Props {
  /** The project the artifacts are in. */
  projectId: string;
  /** The personal space: its list says what it is for. */
  personal: boolean;
  /** Its pages and designs may load from public CDNs and Google Fonts (the project's setting). */
  cdns: boolean;
  /** The project's artifacts, most recently changed first. */
  artifacts: ArtifactSummary[];
  /** The open artifact's key or id (the URL's `artifact`), and how to change it. */
  open: string | null;
  onOpen: (id: string | null) => void;
  /** An item's panel is open over the artifact: Esc is the panel's, not the artifact's. */
  covered: boolean;
  /** A design's frame open on its own (the address's), and how to change it. */
  frame: string | null;
  onFrame: (frame: string | null) => void;
  /** Opens an item's panel. */
  onItem: (id: string) => void;
}

/**
 * The project's artifacts: documents agents (and the user) make in it. The list, or the open one on a page of its own,
 * which follows every write as it lands.
 */
export function Artifacts({ projectId, personal, cdns, artifacts, open, covered, frame, onFrame, onOpen, onItem }: Props) {
  const current = open ? artifacts.find((a) => names(a, open)) : undefined;
  if (current)
    return (
      <FrameNetwork.Provider value={cdns}>
        <ArtifactPage key={current.id} summary={current} personal={personal} covered={covered} frame={frame} onFrame={onFrame} onBack={() => onOpen(null)} onItem={onItem} />
      </FrameNetwork.Provider>
    );
  // The address names an artifact that is not there (deleted, or a stale link): the app is on its way back to the list.
  // Named but not in the list: the app is finding where it went (moved, or gone), so say so meanwhile.
  if (open) return <Loading what="the artifact" />;
  return <ArtifactIndex projectId={projectId} personal={personal} cdns={cdns} artifacts={artifacts} onOpen={onOpen} />;
}

const ALL = "all";
const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** The list: a card per artifact, found by its title or key and narrowed by kind; New makes one of any kind. */
function ArtifactIndex({ projectId, personal, cdns, artifacts, onOpen }: Pick<Props, "projectId" | "personal" | "cdns" | "artifacts" | "onOpen">) {
  const qc = useQueryClient();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ArtifactSummary["kind"] | typeof ALL>(ALL);
  const words = query.trim().toLowerCase();
  const shown = artifacts.filter((a) => (kind === ALL || a.kind === kind) && `${a.title} ${a.key ?? ""}`.toLowerCase().includes(words));
  const kinds = (Object.keys(KIND) as ArtifactSummary["kind"][]).filter((k) => artifacts.some((a) => a.kind === k));
  return (
    <PageSurface kind="resource">
      <ResourceHeader title={personal ? "Your space" : "Artifacts"} detail={files(artifacts.length)}>
        <div className="st-art-actions">
          <NewArtifact projectId={projectId} onCreated={(a) => onOpen(a.key ?? a.id)} />
        </div>
      </ResourceHeader>
      <div className={styles.intro}>
        <p>
          {personal
            ? "Documents, sheets, drawings and pages that belong to no repository. Ask an agent anywhere to put one here, or start one."
            : "Documents, sheets, drawings and pages made in this project, by agents and by you. An open one updates as it is written."}
        </p>
        <label className={styles.cdns}>
          <input
            type="checkbox"
            checked={cdns}
            onChange={(e) => {
              const on = e.target.checked;
              void api.updateProject(projectId, { artifactCdns: on }).then(() => qc.invalidateQueries({ queryKey: keys.project(projectId) }));
            }}
          />
          <span>
            Pages and designs may load libraries and fonts from public CDNs
            <span className={styles.cdnsHint}> (cdnjs, jsDelivr, unpkg and Google Fonts; nothing else, and they still cannot send data anywhere)</span>
          </span>
        </label>
      </div>
      {artifacts.length === 0 ? (
        <p className={styles.none}>Nothing here yet. Start one with New artifact, or ask an agent: “make a sheet of … in my personal space”.</p>
      ) : (
        <div className="st-art-filters">
          <label>
            <Search aria-hidden="true" />
            <input type="search" placeholder="Find an artifact" aria-label="Find an artifact" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <select aria-label="Artifact type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value={ALL}>All types</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KIND[k]}
              </option>
            ))}
          </select>
        </div>
      )}
      <ul className={`st-gallery ${styles.gallery}`} aria-label="Artifacts">
        {shown.map((a) => {
          const Icon = ICON[a.kind];
          return (
            <li key={a.id}>
              <button type="button" className={`st-file ${styles.card}`} data-artifact-id={a.id} onClick={() => onOpen(a.key ?? a.id)}>
                <span className={`st-file-info ${styles.info}`}>
                  <strong>{a.title}</strong>
                  <span>
                    <Icon aria-hidden="true" />
                    {KIND[a.kind]}
                    {a.key && <code>{a.key}</code>}
                  </span>
                  <small className={styles.sub}>
                    {a.item ? (
                      <>
                        {a.item.key && <code>{a.item.key}</code>} {a.item.title}
                      </>
                    ) : (
                      "Not on an item"
                    )}
                  </small>
                  <small className={styles.meta}>
                    <span>
                      Revision {a.revision}, by {by(a)}
                    </span>
                    <span title={new Date(a.updatedAt).toLocaleString()}>{since(a.updatedAt)}</span>
                  </small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {artifacts.length > 0 && shown.length === 0 && (
        <div className="st-no-results">
          No matching artifacts
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setKind(ALL);
            }}
          >
            Clear filters
          </button>
        </div>
      )}
    </PageSurface>
  );
}

/** New artifact: a menu of the kinds; the one made opens. */
function NewArtifact({ projectId, onCreated }: { projectId: string; onCreated: (a: Artifact) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(box, open, close);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const list = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Tab") close();
  };
  const make = (kind: ArtifactSummary["kind"]) => {
    setOpen(false);
    setBusy(true);
    setError(null);
    newArtifact(qc, projectId, kind)
      .then(onCreated, (err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  };
  return (
    <div ref={box} className={styles.newWrap}>
      {error && (
        <span className={styles.newError} role="alert">
          {error}
        </span>
      )}
      <Button ref={button} tone="primary" aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
        <Plus aria-hidden="true" />
        New artifact
      </Button>
      {open && (
        <div ref={menu} className={styles.newMenu} role="menu" aria-label="New artifact" onKeyDown={onKey}>
          {NEW_KINDS.map(({ kind, label }) => {
            const Icon = ICON[kind];
            return (
              <button key={kind} type="button" role="menuitem" tabIndex={-1} onClick={() => make(kind)}>
                <Icon aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Whether the artifact was rewritten while on show: true for a moment after each new revision. */
function useJustUpdated(artifact: Artifact | undefined): boolean {
  const seen = useRef<{ id: string; revision: number } | null>(null);
  const [fresh, setFresh] = useState(false);
  const id = artifact?.id;
  const revision = artifact?.revision;
  const author = artifact?.author;
  useEffect(() => {
    if (id === undefined || revision === undefined) return;
    const before = seen.current;
    seen.current = { id, revision };
    // The user's own writes need no announcement.
    if (before?.id !== id || revision <= before.revision || author === "user") {
      setFresh(false);
      return;
    }
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), 2500);
    return () => clearTimeout(timer);
  }, [id, revision]);
  return fresh;
}

const ALSO_DROPPED = "The edits made right after it were not saved either.";

/** The start of a cell's value, in one line. */
function excerpt(value: string | number | boolean): string {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text;
}

/** The cells the user's edits went over someone else's value in: the first of them by name, and how many more. */
function overCellsText(cells: NonNullable<Artifact["over"]>): string {
  const [{ row, column, author, value }, ...more] = cells as [(typeof cells)[number], ...typeof cells];
  const who = author === "user" ? "elsewhere" : "by an agent";
  const what = value === undefined ? `what was written there ${who} meanwhile` : value === null || value === "" ? `a cell emptied ${who} meanwhile` : `“${excerpt(value)}”, written ${who} meanwhile`;
  const others = more.length === 0 ? "" : `, and so ${more.length === 1 ? "is 1 other cell" : `are ${more.length} other cells`}`;
  return `Your edit of row ${row}, ${column} is saved over ${what}${others}.${value === undefined ? "" : " The history has what was there."}`;
}

/** A task ticked in a text that no longer has it. */
class TaskGone extends Error {}

/** The user's edit in progress, and the revision it started from. */
interface Draft {
  base: number;
  /** What the text was written as: the artifact may become another kind meanwhile. */
  kind: Artifact["kind"];
  title: string;
  content: string;
  /** The title and text it was opened with. */
  opened: { title: string; content: string };
  /** The number of the last save it was opened on top of: it holds what those before it make too. */
  asked: number;
}
/**
 * The text of an artifact, to edit. `asked`: the last save of the page's own asked for. Edits of a sheet or a board on
 * their way are not in it: it is opened with what the server has of one.
 */
const draftOf = (a: Artifact, asked: number): Draft => ({ asked: a.kind === "sheet" || a.kind === "design" ? 0 : asked, base: a.revision, kind: a.kind, title: a.title, content: a.content, opened: { title: a.title, content: a.content } });
/** Whether an artifact is still what the draft was opened with: a revision may have come of the user's own edits saved since. */
const asOpened = (d: Draft, a: Artifact) => a.kind === d.kind && a.title === d.opened.title && a.content === d.opened.content;

function ArtifactPage({
  summary,
  personal,
  covered,
  frame,
  onFrame,
  onBack,
  onItem,
}: {
  summary: ArtifactSummary;
  personal: boolean;
  covered: boolean;
  frame: string | null;
  onFrame: (frame: string | null) => void;
  onBack: () => void;
  onItem: (id: string) => void;
}) {
  const served = useArtifact(summary.id).data;
  const saves = useSaves(summary.id);
  const { sheet: sheetNow, text: textNow, frames: framesNow, chosen: chosenNow, error, lost, ticksGone, over, overCells, away } = saves.shown;
  const setError = (next: string | null) => saves.set({ error: next });
  const artifact = useMemo(
    () => (served && textNow?.kind === served.kind && (textNow.unsavedAt ?? served.revision) === served.revision ? { ...served, content: textNow.content } : served),
    [served, textNow],
  );
  // What could not be saved gives way to a later revision.
  useEffect(() => {
    if (served && textNow?.unsavedAt !== undefined && served.revision > textNow.unsavedAt) {
      // No later save holds it: it stays to be copied.
      saves.saveFailed = false;
      saves.set({ text: null });
    }
  }, [served, textNow]);
  const fresh = useJustUpdated(artifact);
  const [history, setHistory] = useState(false);
  /** An earlier revision on show; null is the current one. */
  const [viewing, setViewing] = useState<number | null>(null);
  const [mode, setMode] = useState<"document" | "changes">("document");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [artifact?.revision, viewing]);
  const qc = useQueryClient();
  // An artifact the user just made from text opens ready to be written.
  useEffect(() => {
    if (!artifact || !editOnOpen.has(artifact.id)) return;
    editOnOpen.delete(artifact.id);
    setDraft(draftOf(artifact, saves.asked));
  }, [artifact]);

  // The list's row is there before the content is, and after a write it is the newer of the two.
  const latest = artifact && artifact.revision >= summary.revision ? artifact : summary;
  const revisions = useArtifactRevisions(summary.id, history).data;
  const past = useArtifactAt(summary.id, viewing);
  const doc = viewing === null ? artifact : past.data;
  const shown = viewing === null ? latest : (past.data ?? { ...latest, revision: viewing });
  // The kind of the content on show: a kind can change, so an earlier revision may be another one, and a list newer than
  // the content may already say the next.
  const kind = (doc ?? latest).kind;
  // What a revision is compared with: the one kept before it, which is not always the number before.
  const earlier = revisions?.find((r) => r.revision < shown.revision)?.revision ?? null;
  const before = useArtifactAt(summary.id, mode === "changes" ? earlier : null);

  const show = (revision: number) => {
    setViewing(revision === latest.revision ? null : revision);
    saves.quiet();
  };
  const closeHistory = () => {
    setHistory(false);
    setViewing(null);
    setMode("document");
  };
  const isSheet = kind === "sheet";
  const sheet = useMemo(() => (isSheet && doc ? readSheet(doc.content) : null), [isSheet, doc]);
  const copy = () => doc && void navigator.clipboard?.writeText(sheet ? toTsv(sheet) : doc.content).then(() => setCopied(true), () => {});
  const failed = (err: unknown) => saves.tell(err instanceof Error ? err.message : String(err), err);
  /**
   * A change the page saves by itself says what kind it was made to, and is refused when the artifact is another by then:
   * it never turns back what an agent has just made something else. Edits of a sheet kept while the server was away are
   * refused also when it was rewritten meanwhile. True when that is why `err` refused it.
   */
  const refused = (err: unknown): boolean => {
    const now = became(err);
    if (!now) return false;
    saves.refusals++;
    saves.tell(
      now.kind === "sheet" && now.kind === saves.base?.kind
        ? "The sheet changed while you were editing it, and it is not certain where your last change belongs now, so it was not saved."
        : now.kind === saves.base?.kind
          ? `Rewritten by ${by(now)} while slate was not answering, so your last change was not saved.`
          : `This became ${A_KIND[now.kind]} while you were changing it, so your last change was not saved.`,
      err,
    );
    void qc.invalidateQueries({ queryKey: keys.artifact(summary.id) });
    return true;
  };
  /** What the user has that a save did not take: `edited`, or what is shown of the ones on their way. */
  const version = (edited?: string) => edited ?? saves.shown.text?.content ?? (saves.shown.sheet ? toTsv(saves.shown.sheet) : null);
  /** A save that did not go through: what the user has of it is there to copy, as it may not stay on show. */
  const unsaved = (err: unknown, edited?: string) => {
    const mine = version(edited);
    if (err instanceof ApiError && err.status === 404) return saves.deleted(summary.title, mine);
    if (refused(err)) return saves.set({ lost: mine });
    failed(err);
    saves.saveFailed = true;
    saves.set({ lost: mine });
  };
  /** A save that holds all an earlier one did went through: what is said of that one is no longer so. */
  const saved = () => {
    if (saves.saveFailed) setError(null);
  };
  const alsoDropped = () => {
    if (saves.gone) return;
    const e = saves.shown.error;
    if (!e) setError("The change before this one was not saved, so this one was not saved either.");
    else if (!e.endsWith(ALSO_DROPPED)) saves.tellMore(ALSO_DROPPED);
  };
  /** For a save made now: whether such a refusal came since, and it is to be dropped. */
  const unlessRefused = () => {
    const before = saves.refusals;
    return () => {
      if (saves.refusals === before) return false;
      alsoDropped();
      return true;
    };
  };
  /** The whole artifact was written by the user's own hand: nothing made to it before is left to save. */
  const wholeWritten = (written: Artifact, n: number) => {
    saves.answered(written, true, n);
    qc.setQueryData(keys.artifact(summary.id), written);
    if (saves.textRun.unanswered === 0) saves.set({ text: null });
    saved();
  };
  const [restoring, setRestoring] = useState(false);
  const restore = () => {
    if (viewing === null || restoring) return;
    setRestoring(true);
    saves.begin(served);
    const old = past.data;
    // After the saves made before it, which would otherwise put back what the user has just left for this revision.
    void saves.queue
      .whole(async (signal) => {
        if (saves.queue.away) {
          // It may have been restored without an answer, and not over what was written since.
          const now = await api.artifact(summary.id);
          if (saves.base && now.revision !== saves.base.revision) {
            if (old && now.author === "user" && now.kind === old.kind && now.title === old.title && now.content === old.content) return now;
            throw new Error(`Rewritten by ${by(now)} while slate was not answering, so revision ${viewing} was not restored.`);
          }
        }
        return api.restoreArtifact(summary.id, viewing, signal);
      })
      .then((restored) => {
        if (!restored) return;
        // No text being written holds it.
        wholeWritten(restored, Number.POSITIVE_INFINITY);
        setViewing(null);
      }, failed)
      .finally(() => setRestoring(false));
  };

  const design = useMemo(() => {
    if (kind !== "design" || !doc) return null;
    const read = readDesign(doc.content);
    return viewing === null ? withFrames(read, framesNow, chosenNow) : read;
  }, [kind, doc, viewing, framesNow, chosenNow]);
  // The frame open on its own, while it is on the board and the current revision is on show.
  const focused = design && viewing === null && frame && design.frames.some((f) => f.id === frame) ? frame : null;
  // In an earlier revision the open frame stays open, as it was then, beside the frame as it is now.
  const opened = design && frame && design.frames.some((f) => f.id === frame) ? frame : null;
  const now = useMemo(() => {
    if (viewing === null || !opened || artifact?.kind !== "design") return undefined;
    return readDesign(artifact.content)?.frames.find((f) => f.id === opened);
  }, [viewing, opened, artifact]);
  // The server is told which frame is open, so an agent asked about "this one" knows; and that none is, on the way out.
  // The page tells it again when it comes back into view (the daemon may have restarted since), with the selection.
  const selectionRef = useRef<Parameters<typeof api.focusFrame>[2]>(null);
  useEffect(() => {
    if (kind !== "design") return;
    selectionRef.current = null;
    void api.focusFrame(summary.id, focused).catch(() => {});
    if (!focused) return;
    const gone = () => navigator.sendBeacon?.(`/api/artifacts/${summary.id}/focus`, new Blob([JSON.stringify({ frame: null })], { type: "text/plain" }));
    const back = () => {
      if (document.visibilityState === "visible") void api.focusFrame(summary.id, focused, selectionRef.current).catch(() => {});
    };
    window.addEventListener("pagehide", gone);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      window.removeEventListener("pagehide", gone);
      void api.focusFrame(summary.id, null).catch(() => {});
    };
  }, [kind, summary.id, focused]);
  /** Whether this page is still on show: a branch made just before it was left opens nothing. */
  const onShow = useRef(true);
  useEffect(() => {
    onShow.current = true;
    return () => void (onShow.current = false);
  }, []);
  /**
   * In the order made: an edit is its frame's whole content, so an earlier one arriving last would bring the old frame
   * back. The edited frame shows at once, and the next edit is made to it, not to what an earlier answer tells.
   */
  const sendDesignOps = (ops: DesignOp[]) => {
    saves.quiet();
    const n = saves.begin(served);
    const edits = saves.frameRun;
    edits.unanswered++;
    const written = framesWritten(design ?? readDesign(""), ops);
    saves.set({ frames: { ...saves.shown.frames, ...written }, chosen: { ...saves.shown.chosen, ...framesChosen(design ?? readDesign(""), ops) } });
    // Only the answer to a branch tells which frame is new.
    const branch = ops.some((op) => op.op === "duplicate_frame");
    void saves.queue
      .ops(
        ops,
        async (all, signal) => {
          // Sent once more, the frame may be there already, and be read by now.
          const was = saves.queue.away ? saves.base : qc.getQueryData<Artifact>(keys.artifact(summary.id));
          const before = new Set(readDesign(was?.content ?? "").frames.map((f) => f.id));
          const answer = await saves.write({
            n,
            ops: all,
            send: (expectedRevision, left) => api.updateArtifact(summary.id, { expectedKind: "design", ops: newestEdits(left), expectedRevision, burst: saves.made || false }, signal),
            made: (now, before, sent) => opsMade(readDesign(now.content), readDesign(before.content), sent),
            // An agent's change to the same frame stays as an iteration of it.
            clash: (now, base, left) => (sameFrames(readDesign(now.content), readDesign(base.content), left) ? "beside" : "over"),
            adds: (op) => op.op === "duplicate_frame" || op.op === "add_frame",
          });
          return { answer, added: branch ? readDesign(answer.content).frames.find((f) => !before.has(f.id)) : undefined };
        },
        { dropped: unlessRefused() },
      )
      .then(
        (done) => {
          if (!done) return;
          qc.setQueryData(keys.artifact(summary.id), done.answer);
          for (const frame of Object.keys(written)) {
            if (!(frame in edits.unsaved)) continue;
            delete edits.unsaved[frame];
            if (Object.keys(edits.unsaved).length === 0) saved();
          }
          // A branch opens the new frame.
          if (branch && done.added && onShow.current) onFrame(done.added.id);
        },
        (err: unknown) => {
          const board = readDesign(qc.getQueryData<Artifact>(keys.artifact(summary.id))?.content ?? "");
          // Of a board that is gone, all of it.
          const gone = err instanceof ApiError && err.status === 404;
          unsaved(err, gone ? JSON.stringify(withFrames(board, saves.shown.frames, saves.shown.chosen), null, 2) : Object.values(written)[0]);
          if (saves.saveFailed) Object.assign(edits.unsaved, written);
          void qc.invalidateQueries({ queryKey: keys.artifact(summary.id) });
        },
      )
      .finally(() => {
        if (--edits.unanswered > 0) return;
        // A frame keeps what was not saved, and its next edit saves it too.
        const kept = edits.unsaved;
        if (Object.keys(kept).length > 0) qc.setQueryData<Artifact>(keys.artifact(summary.id), (a) => (a?.kind === "design" ? { ...a, content: JSON.stringify(withFrames(readDesign(a.content), kept)) } : a));
        edits.unsaved = {};
        saves.set({ frames: {}, chosen: {} });
      });
  };

  const sendOps = (ops: SheetOp[]) => {
    if (!sheet) return;
    const edits = saves.sheetRun;
    // Typed while the one before it was refused: it counts rows with that one made.
    if (edits.refused) {
      alsoDropped();
      return saves.set({ lost: toTsv(withOps(saves.shown.sheet ?? sheet, ops)) });
    }
    const n = saves.begin(served);
    saves.beginSheet(served);
    saves.quiet();
    saves.set({ sheet: withOps(saves.shown.sheet ?? sheet, ops) });
    edits.unanswered++;
    // Ops name rows and columns by number, counted with the edits before them made: one goes once the last is answered,
    // and not at all when that was refused.
    void saves.queue
      .ops(saves.sheetEdits(ops), (all, signal) => saves.writeSheet(all, signal, n), {
        dropped: () => {
          if (edits.refused) alsoDropped();
          return edits.refused;
        },
      })
      .then(
        (written) => {
          if (written) qc.setQueryData(keys.artifact(summary.id), written);
        },
        (err: unknown) => {
          edits.refused = true;
          unsaved(err);
          // Given up on rather than refused, it may have been made all the same.
          void qc.invalidateQueries({ queryKey: keys.artifact(summary.id) });
        },
      )
      .finally(() => {
        edits.unanswered--;
        saves.endSheet();
      });
  };
  /** While the user types in a cell the sheet stays as they see it: the cell is of that one, wherever its row goes. */
  const holdSheet = (hold: boolean) => {
    const run = saves.sheetRun;
    if (hold === run.held) return;
    if (hold && sheet) {
      saves.begin(served);
      saves.beginSheet(served);
      run.held = true;
      saves.set({ sheet: saves.shown.sheet ?? sheet });
    } else if (!hold) {
      run.held = false;
      saves.endSheet();
    }
  };

  /** A canvas saves itself as it is drawn: each save is the whole drawing and a step of one revision, and the last wins. */
  const saveCanvas = (content: string) => {
    saves.quiet();
    textMade("canvas", content);
    return saves.queue
      .whole(wholeText("canvas", content), { newest: true, dropped: unlessRefused() })
      .then(textSaved, textFailed)
      .finally(textAnswered);
  };
  /** Sends all of a page or a drawing. */
  const wholeText = (kind: "html" | "canvas", content: string) => {
    let signal: AbortSignal;
    const write = {
      n: saves.asked,
      send: (expectedRevision: number | undefined) => api.updateArtifact(summary.id, { expectedKind: kind, content, expectedRevision, burst: saves.made || false }, signal),
      made: (now: Artifact) => now.kind === kind && (now.content === content || (kind === "canvas" && wording(now.content) === wording(content))),
    };
    return (given: AbortSignal) => {
      signal = given;
      return saves.write(write);
    };
  };
  /** A text on its way to be saved is shown meanwhile. */
  const textMade = (kind: Artifact["kind"], content: string) => {
    saves.begin(served);
    saves.set({ text: { kind, content } });
    const run = saves.textRun;
    if (run.unanswered++ === 0) Object.assign(run, { revision: artifact?.revision ?? 0, failed: false, unsure: [], moved: false });
  };
  const textSaved = (written: Artifact | null) => {
    if (!written) return null;
    Object.assign(saves.textRun, { revision: written.revision, failed: false, unsure: [] });
    qc.setQueryData(keys.artifact(summary.id), written);
    saved();
    return written.content;
  };
  const textFailed = (err: unknown) => {
    unsaved(err);
    saves.textRun.failed = saves.saveFailed;
    return null;
  };
  /** Once the last save of a text is answered, the page shows what the server has; or what it could not save, which the next save holds too. */
  const textAnswered = () => {
    const run = saves.textRun;
    if (--run.unanswered > 0) return;
    const { text } = saves.shown;
    saves.set({ text: run.failed && text ? { ...text, unsavedAt: run.revision } : null });
  };

  /** A web page edited in place: shown at once, saved as a step of the user's revision. */
  const [pageSelection, setPageSelection] = useState<string | null>(null);
  const writePage = (content: string) => {
    if (!artifact) return;
    saves.quiet();
    pageWritten.current = content;
    textMade("html", content);
    // In the order made: each save is the whole page, so an earlier one arriving last would bring the old page back.
    void saves.queue
      .whole(wholeText("html", content), { dropped: unlessRefused() })
      .then(textSaved, textFailed)
      .finally(textAnswered);
  };
  /**
   * Undo and redo of the edits made to the page here, in this visit (⌘Z, ⇧⌘Z / Ctrl+Y): each writes the earlier content
   * back; a change from elsewhere (an agent, Edit source) ends both.
   */
  const pageUndo = useRef<string[]>([]);
  const pageRedo = useRef<string[]>([]);
  const pageWritten = useRef<string | null>(null);
  useEffect(() => {
    if (!artifact) return;
    if (pageWritten.current !== null && artifact.content !== pageWritten.current) {
      pageUndo.current = [];
      pageRedo.current = [];
      pageWritten.current = null;
    }
  }, [artifact?.content]);
  const savePage = (content: string) => {
    if (!artifact) return;
    // What was last written, which a second key or edit may follow before the page is drawn with it.
    pageUndo.current.push(pageWritten.current ?? artifact.content);
    pageRedo.current = [];
    writePage(content);
  };
  useEffect(() => {
    if (kind !== "html" || viewing !== null || mode !== "document" || draft !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.defaultPrevented || !artifact) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      const key = e.key.toLowerCase();
      const redo = (key === "z" && e.shiftKey) || key === "y";
      if (key !== "z" && key !== "y") return;
      const from = redo ? pageRedo.current : pageUndo.current;
      const to = redo ? pageUndo.current : pageRedo.current;
      const content = from.pop();
      if (content === undefined) return;
      e.preventDefault();
      to.push(pageWritten.current ?? artifact.content);
      writePage(content);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** A task ticked in the document is ticked in its markdown, wherever the task is if that was rewritten meanwhile: a step of the user's revision. */
  const tickTask = (line: number) => {
    if (!artifact) return;
    const content = toggleTask(artifact.content, line);
    if (content === null) return;
    saves.quiet();
    textMade("markdown", content);
    const run = saves.textRun;
    const seen = artifact.content;
    const rewritten = (err: unknown) => {
      const now = became(err);
      return now?.kind === "markdown" ? now : null;
    };
    const n = saves.asked;
    const tick = async (signal: AbortSignal, behind: boolean): Promise<Artifact> => {
      const write = (expectedRevision: number) => api.updateArtifact(summary.id, { expectedKind: "markdown", content, expectedRevision, burst: saves.made || false }, signal);
      /** The tick made to a text rewritten meanwhile, where its task is by then. */
      const elsewhere = async (now: Artifact): Promise<Artifact> => {
        run.moved = true;
        for (;;) {
          const next = tickIn(now.content, seen, line);
          if ("missing" in next || next.content === now.content) saves.rebased(now);
          if ("missing" in next) throw new TaskGone(`This was rewritten meanwhile, and ${next.missing}, so your change to that task was not saved.`);
          if (next.content === now.content) return api.artifact(summary.id);
          try {
            return await api.updateArtifact(summary.id, { expectedKind: "markdown", content: next.content, expectedRevision: now.revision, burst: saves.made || false }, signal);
          } catch (err) {
            const newer = rewritten(err);
            if (!newer) throw err;
            now = newer;
          }
        }
      };
      if (run.moved && saves.base) return elsewhere(saves.base);
      const { unsure, revision } = run;
      run.unsure = unsure.includes(content) ? unsure : [...unsure, content];
      if (behind && unsure.length > 0) {
        // Unless the page has seen that the revision after it is someone else's.
        const read = qc.getQueryData<Artifact>(keys.artifact(summary.id));
        return !read || read.revision <= revision || unsure.includes(read.content) ? eitherRevision(revision, write) : write(revision);
      }
      return write(revision).catch((err: unknown) => {
        // A tick that failed for want of an answer may have been saved: this one is made to it.
        const now = rewritten(err);
        if (!now) throw err;
        if (!unsure.includes(now.content)) return elsewhere(now);
        run.revision = now.revision;
        return write(now.revision);
      });
    };
    // One after the other, each against the revision the one before it made: a tick is made to the text with that one in it.
    void saves.queue
      .whole(
        async (signal, behind) => {
          saves.sending({ n, made: (now) => now.kind === "markdown" && now.content === content });
          const written = await tick(signal, behind);
          saves.answered(written, !run.moved, n);
          return written;
        },
        { dropped: unlessRefused() },
      )
      .then(textSaved, (err: unknown) => {
        void qc.invalidateQueries({ queryKey: keys.artifact(summary.id) });
        if (!(err instanceof TaskGone)) return void textFailed(err);
        // The text shows as it is now; the ticks behind it are other tasks.
        saves.tickGone(err.message, err);
        // No later save makes good what failed before it.
        saves.saveFailed = run.failed = false;
      })
      .finally(textAnswered);
  };

  /** The number of the Save made of the text on show. */
  const savedAs = useRef(0);
  /** Of the saves asked for before the text was opened, those that are in it: what was written in the editor before is not. */
  const within = (d: Draft) => (n: number) => n <= d.asked && !saves.texts.has(n);
  /** Whether a revision holds nothing the text on show does not: its own Save, or edits of the page it was opened on top of. */
  const holds = (d: Draft, a: Artifact) => asOpened(d, a) || (a.title === d.opened.title && saves.ours(a, within(d))) || saves.ours(a, (n) => n === savedAs.current);
  // Told by what the server has: with an edit of the page's own on its way, the text on show is still that edit.
  const stale = draft !== null && served !== undefined && served.revision !== draft.base && !holds(draft, served);
  // A drawing is opened as the page words it, which is not how the server does.
  const asShown = (d: Draft, a: Artifact) => d.content === a.content || (d.kind === "canvas" && a.kind === "canvas" && sameText("canvas", a.content, d.content));
  const dirty = draft !== null && artifact !== undefined && (draft.title.trim() !== artifact.title || !asShown(draft, artifact));
  useUnsaved(draft !== null && (dirty || stale));
  /** Called off by Cancel, while it waits for a server that is away. */
  const savingNow = useRef<{ off: boolean } | null>(null);
  const callOff = () => {
    if (savingNow.current) savingNow.current.off = true;
    savingNow.current = null;
    setSaving(false);
  };
  const save = () => {
    if (!draft || !artifact || saving || !draft.title.trim()) return;
    setSaving(true);
    saves.quiet();
    const n = (savedAs.current = saves.begin(served));
    saves.texts.add(n);
    const over = artifact.revision;
    const title = draft.title.trim();
    const mine = { off: false };
    savingNow.current = mine;
    // After the edits made before it, which would otherwise be saved over it. Against the revision on the page: saving
    // over a newer one is the user's choice, made with it in view; one that only holds those edits is no other text.
    void saves.queue
      .whole((signal, behind) => {
        const saved = (a: Artifact) => a.kind === draft.kind && a.title === title && sameText(a.kind, a.content, draft.content);
        saves.sending({ n, made: saved, titled: true });
        const write = (expectedRevision: number) =>
          api.updateArtifact(summary.id, { title, kind: draft.kind, content: draft.content, expectedRevision }, signal).catch(async (err: unknown) => {
            // Saved already, by a send whose answer did not come.
            const now = became(err) && (await api.artifact(summary.id));
            if (now && now.author === "user" && saved(now)) return now;
            // The page it was written on is gone, and nobody is asked: both are in the history.
            if (now && now.kind === draft.kind && !onShow.current) {
              const written = await api.updateArtifact(summary.id, { title, content: draft.content, expectedRevision: now.revision }, signal);
              saves.wroteOver(now);
              return written;
            }
            throw err;
          });
        const now = qc.getQueryData<Artifact>(keys.artifact(summary.id));
        const newer = now && now.revision > over ? now : null;
        if (newer && asOpened(draft, newer)) return write(newer.revision);
        if (!behind) return write(over);
        // Left behind an edit that may have been saved: on top of that one, but of no revision that has shown and is not
        // this page's, be it the user's from another tab.
        if (now && now.revision >= over && now.title === draft.opened.title && saves.unanswered(now, within(draft))) return write(now.revision);
        return !newer || holds(draft, newer) ? eitherRevision(newer?.revision ?? over, write) : write(over);
      }, { dropped: () => mine.off })
      .then(
        (written) => {
          if (written) wholeWritten(written, n);
          if (mine.off) return;
          // What was typed since Save, which may have waited long for the server, is an edit of what was saved.
          setDraft((d) => (d && written && d !== draft ? { ...d, base: written.revision, kind: written.kind, opened: { title: written.title, content: written.content } } : null));
        },
        (err: unknown) => {
          // Rewritten in the moment between: the page is about to show that revision, and says so.
          // The text may be gone with the page it was written on: said when the user is back.
          if (!onShow.current) return unsaved(err, draft.content);
          if (err instanceof ApiError && err.status === 404) return saves.deleted(title, draft.content);
          if (!became(err)) return failed(err);
          void qc.invalidateQueries({ queryKey: keys.artifact(summary.id) });
        },
      )
      .finally(() => {
        if (savingNow.current !== mine) return;
        savingNow.current = null;
        setSaving(false);
      });
  };

  /** Leaving with an edit not saved asks first. */
  const [leaving, setLeaving] = useState(false);
  const back = () => (draft && (dirty || stale) ? setLeaving(true) : onBack());
  // Esc steps back once: out of the history, then out of the artifact. An edit in progress is not left by a key.
  useKeys((e) => {
    if (e.key !== "Escape" || covered || draft) return false;
    if (history) closeHistory();
    else onBack();
  });
  // What the text makes is drawn a beat behind the typing, so a long document or a page's scripts do not run per key.
  const previewed = useDeferredValue(draft?.content ?? "");
  const [framed, setFramed] = useState(previewed);
  useEffect(() => {
    // The first text shows at once; after that the frame waits for a pause in the typing.
    if (framed === "") return setFramed(previewed);
    const timer = setTimeout(() => setFramed(previewed), 400);
    return () => clearTimeout(timer);
  }, [previewed]);

  const flushCanvas = useRef<(() => void) | null>(null);
  const editLabel = kind === "markdown" ? "Edit" : kind === "html" ? "Edit source" : "Edit as text";
  const edit = () => {
    if (!served || !artifact) return;
    closeHistory();
    savedAs.current = 0;
    // Strokes that wait for a pause to be saved are in the text too.
    flushCanvas.current?.();
    const { text } = saves.shown;
    setDraft(draftOf(kind === "canvas" && text?.kind === "canvas" ? { ...served, content: text.content } : artifact, saves.asked));
  };
  const [moving, setMoving] = useState(false);
  const atRevision = viewing === null ? "" : `?revision=${viewing}`;
  const pageHref = `/pages/${encodeURIComponent(summary.key ?? summary.id)}${atRevision}`;
  const kitHref = `/api/artifacts/${encodeURIComponent(summary.id)}/kit${atRevision}`;
  const hasKit = kind === "design" && !!design && design.frames.length > 0;
  /** The one action the bar shows for this kind; the rest are under ⋯. */
  const primary: "edit" | "open" | "copy" | "kit" | null =
    kind === "markdown" || kind === "canvas" ? "edit" : kind === "html" ? "open" : kind === "sheet" ? "copy" : kind === "design" ? (hasKit ? "kit" : "edit") : null;
  /**
   * Its PDF, by the server's browser; without one, or when that fails, the same layout in a tab of its own, which this
   * browser prints. A web page and a site have none.
   */
  const health = useQuery({ queryKey: keys.health, queryFn: api.health });
  const [pdf, setPdf] = useState<"making" | { failed: string; print: string } | { note: string } | null>(null);
  const anyChosen = !!design && design.frames.some((f) => f.chosen) && !design.frames.every((f) => f.chosen);
  const pdfAction = (label: string, frames: "all" | "chosen" | null): Action => {
    const of = new URLSearchParams({ ...(viewing === null ? {} : { revision: String(viewing) }), ...(frames === "chosen" ? { frames } : {}) });
    const print = `/print.html?${new URLSearchParams([["artifact", summary.key ?? summary.id], ...of])}&print`;
    if (health.data?.browser === null) return { label, icon: Printer, href: print, external: true, title: "Laid out for paper in a new tab: choose Save as PDF in the print dialog" };
    const make = () => {
      setPdf("making");
      api.artifactPdf(summary.id, of.size > 0 ? `?${of}` : "").then(
        ({ file, note }) => {
          setPdf(note ? { note } : null);
          saveFile(file, file.name);
        },
        (err: unknown) => setPdf({ failed: err instanceof Error ? err.message : String(err), print }),
      );
    };
    return { label, icon: Printer, onSelect: make, disabled: pdf === "making", title: "Laid out for paper" };
  };
  const pdfs: Action[] =
    kind === "html" || kind === "site" ? [] : anyChosen ? [pdfAction("PDF, all frames", "all"), pdfAction("PDF, chosen frames", "chosen")] : [pdfAction("Download PDF", null)];
  const more: Action[] = [
    ...(primary !== "edit"
      ? [{ label: editLabel, icon: Pencil, onSelect: edit, disabled: !artifact || viewing !== null, title: viewing !== null ? "Go back to the current revision to edit" : undefined }]
      : []),
    ...(kind === "html" && primary !== "open" ? [{ label: "Open in a tab", icon: ExternalLink, href: pageHref, external: true }] : []),
    ...(primary !== "copy" ? [{ label: copied ? "Copied" : COPY[kind], icon: copied ? Check : Copy, onSelect: copy, disabled: !doc, stay: true }] : []),
    ...(kind !== "site"
      ? [{ label: kind === "design" ? "Board page" : "Download", icon: Download, href: `/api/artifacts/${encodeURIComponent(summary.id)}/download${atRevision}`, download: true, title: DOWNLOAD[kind] }]
      : []),
    ...pdfs,
    ...(hasKit && primary !== "kit" ? [{ label: "Kit", icon: Package, href: `${kitHref}${atRevision ? "&" : "?"}frames=all`, download: true }] : []),
    { label: "Move…", icon: FolderInput, onSelect: () => setMoving(true), title: "Move it to another project, or attach it to an item" },
    { label: "Delete", icon: Trash2, danger: true, onSelect: () => void api.deleteArtifact(summary.id).then(onBack, failed) },
  ];
  /** The cards it belongs to: the one it is attached to, then the ones that link to it. */
  const cards = [
    ...(latest.item ? [{ id: latest.item.id, key: latest.item.key, title: latest.item.title, attached: true }] : []),
    ...(artifact?.referencedBy ?? []).map((i) => ({ id: i.id, key: i.key, title: i.title, attached: false })),
  ];
  /** Text that renders is edited beside its result. */
  const split = draft !== null && (draft.kind === "markdown" || draft.kind === "html");

  return (
    <article className={styles.page} aria-label={latest.title} data-kind={kind}>
      <div className={styles.top}>
        <button type="button" className={`st-art-back ${styles.back}`} aria-label="Back to artifacts" title="Back to artifacts (Esc)" onClick={back}>
          <ArrowLeft aria-hidden="true" />
          <span>{personal ? "Your space" : "Artifacts"}</span>
        </button>
        <div className={styles.titles}>
          {draft ? (
            <input className={`input ${styles.titleInput}`} aria-label="Title" value={draft.title} maxLength={500} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          ) : (
            <h1>{shown.title}</h1>
          )}
          <p className={styles.facts}>
            <ItemKey value={latest.key} />
            <span>{KIND[kind]}</span>
            <button
              type="button"
              className={styles.revision}
              data-fresh={(fresh && viewing === null) || undefined}
              aria-live="polite"
              aria-pressed={history}
              title="Show or hide the history"
              onClick={() => (history ? closeHistory() : setHistory(true))}
            >
              {fresh && viewing === null ? `Updated to revision ${shown.revision}` : `Revision ${shown.revision}`}
            </button>
            <span className={styles.by} title={new Date(shown.updatedAt).toLocaleString()}>
              by {by(shown)}, {since(shown.updatedAt)}
            </span>
            {cards.length > 0 && (
              <span className={styles.onCards}>
                <span>{cards.length === 1 ? "Card" : "Cards"}</span>
                {cards.map((c) => (
                  <button key={c.id} type="button" className={styles.onCard} onClick={() => onItem(c.id)} title={`${c.attached ? "Attached to" : "Links to it"}: ${c.key ? `${c.key} ` : ""}${c.title}`}>
                    {c.key ?? c.title}
                  </button>
                ))}
              </span>
            )}
          </p>
        </div>
        <div className={`st-art-actions ${styles.actions}`}>
          {draft ? (
            <>
              <Button
                onClick={() => {
                  callOff();
                  setDraft(null);
                  setLeaving(false);
                }}
              >
                Cancel
              </Button>
              <Button tone="primary" onClick={save} disabled={saving || !draft.title.trim() || (!dirty && !stale)}>
                {stale ? `Save over revision ${artifact?.revision}` : "Save"}
              </Button>
            </>
          ) : (
            <>
              <Button className={styles.history} aria-pressed={history} onClick={() => (history ? closeHistory() : setHistory(true))}>
                <HistoryIcon aria-hidden="true" />
                <span>History</span>
              </Button>
              {primary === "edit" && (
                <Button tone={kind === "markdown" ? "primary" : "outline"} disabled={!artifact || viewing !== null} title={viewing !== null ? "Go back to the current revision to edit" : undefined} onClick={edit}>
                  <Pencil aria-hidden="true" />
                  <span>{editLabel}</span>
                </Button>
              )}
              {primary === "open" && (
                <a className="st-button st-button-outline" data-tone="outline" href={pageHref} target="_blank" rel="noopener noreferrer" title="Open the page full size in a tab of its own">
                  <ExternalLink aria-hidden="true" />
                  <span>Open in a tab</span>
                </a>
              )}
              {primary === "copy" && (
                <Button onClick={copy} disabled={!doc}>
                  {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  <span>{copied ? "Copied" : COPY[kind]}</span>
                </Button>
              )}
              {primary === "kit" && design && (
                <KitDownload className="st-button st-button-outline" href={kitHref} total={design.frames.length} chosen={design.frames.filter((f) => f.chosen).length} />
              )}
              <ActionMenu
                className={`st-button st-button-outline ${styles.more}`}
                label="More actions"
                actions={more}
                panel={
                  moving ? (
                    <MoveArtifact
                      artifact={latest}
                      onClose={() => setMoving(false)}
                      onMoved={(moved) => {
                        void qc.invalidateQueries();
                        if (moved.projectId !== latest.projectId) navigate({ project: moved.projectId, view: "artifacts", artifact: moved.id, item: null, frame: null });
                      }}
                    />
                  ) : null
                }
              />
            </>
          )}
        </div>
      </div>

      {away && (
        <p className={styles.notice} role="alert">
          <span>slate is not answering. Your changes are kept here, and saved once it is back.</span>
        </p>
      )}
      {over && (
        <p className={styles.notice} role="status">
          <span>
            {over.author === "user" ? `Revision ${over.revision} was saved elsewhere` : `An agent saved revision ${over.revision}`} {over.away ? "while slate was not answering" : "just before your save"}. Your version is saved on top; revision {over.revision} stays in the history.
          </span>
          <button type="button" className="btn btn-link" onClick={() => saves.set({ over: null })}>
            Dismiss
          </button>
        </p>
      )}
      {overCells.length > 0 && (
        <p className={styles.notice} role="status">
          <span>{overCellsText(overCells)}</span>
          <button type="button" className="btn btn-link" onClick={() => saves.set({ overCells: [] })}>
            Dismiss
          </button>
        </p>
      )}
      {ticksGone.length > 0 && (
        <p className={styles.notice} role="alert">
          <span>{ticksGone.map(wordsOf).join(" ")}</span>
          <button type="button" className="btn btn-link" onClick={() => saves.set({ ticksGone: [] })}>
            Dismiss
          </button>
        </p>
      )}
      {error && (
        <p className={styles.notice} role="alert">
          <span>{error}</span>
          {lost !== null && <CopyVersion text={lost} />}
          <button type="button" className="btn btn-link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </p>
      )}
      {pdf === "making" && (
        <p className={styles.notice} role="status">
          <span>Making the PDF…</span>
        </p>
      )}
      {pdf !== null && pdf !== "making" && (
        <p className={styles.notice} role="alert">
          <span>{"note" in pdf ? pdf.note : `The PDF could not be made: ${pdf.failed}`}</span>
          {"print" in pdf && (
            <a className="btn btn-link" href={pdf.print} target="_blank" rel="noopener noreferrer" onClick={() => setPdf(null)}>
              Print it from this browser
            </a>
          )}
          <button type="button" className="btn btn-link" onClick={() => setPdf(null)}>
            Dismiss
          </button>
        </p>
      )}
      {leaving && (
        <p className={styles.notice} role="alert">
          <span>Your edit is not saved. Leave without saving it?</span>
          <button
            type="button"
            className="btn btn-link"
            onClick={() => {
              callOff();
              onBack();
            }}
          >
            Leave without saving
          </button>
          <button type="button" className="btn btn-link" onClick={() => setLeaving(false)}>
            Keep editing
          </button>
        </p>
      )}
      {stale && artifact && (
        <p className={styles.notice} role="status">
          <span>
            Rewritten by {by(artifact)} while you were editing: it is now at revision {artifact.revision}
            {artifact.kind === draft?.kind ? "" : `, and ${A_KIND[artifact.kind]}`}. Saving replaces that text with yours; it stays in the history.
          </span>
        </p>
      )}
      {viewing !== null && (
        <p className={styles.notice} role="status">
          <span>
            {past.isError ? `Revision ${viewing} is no longer kept.` : `This is revision ${viewing}. The current one is revision ${latest.revision}.`}
          </span>
          {!past.isError && (
            <button type="button" className="btn btn-link" disabled={restoring} onClick={restore}>
              Restore this revision
            </button>
          )}
          <button type="button" className="btn btn-link" onClick={() => setViewing(null)}>
            Back to current
          </button>
        </p>
      )}

      <div className={styles.stage}>
        <div className={`slate-island ${styles.view}`}>
        {draft ? (
          <div className={styles.editing} data-split={split || undefined}>
            <textarea
              className={styles.editor}
              aria-label="Content"
              spellCheck={false}
              autoFocus
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  save();
                }
              }}
            />
            {split && (
              <div className={styles.preview} aria-label="Preview">
                {draft.kind === "html" ? (
                  <HtmlFrame content={framed} title={`${draft.title}, preview`} />
                ) : (
                  <Suspense fallback={null}>
                    <ArtifactDoc content={previewed} title={draft.title} />
                  </Suspense>
                )}
              </div>
            )}
          </div>
        ) : sheet && mode === "document" ? (
          <div className={styles.fill}>
            <SheetGrid sheet={viewing === null ? (sheetNow ?? sheet) : sheet} readOnly={viewing !== null} onOps={sendOps} onHold={holdSheet} />
          </div>
        ) : design && mode === "document" ? (
        <DesignBoard
          design={design}
          readOnly={viewing !== null}
          focus={opened}
          fonts={(svg) => api.inlineFonts(summary.id, svg)}
          pageUrl={(f, iteration) => {
            const query = [viewing === null ? "" : `revision=${viewing}`, iteration === null ? "" : `iteration=${iteration}`].filter(Boolean).join("&");
            return `/pages/${encodeURIComponent(summary.key ?? summary.id)}/${encodeURIComponent(f.id)}${query ? `?${query}` : ""}`;
          }}
          now={now ? { frame: now, revision: latest.revision, revisionShown: shown.revision } : undefined}
          onFocus={onFrame}
          onOps={sendDesignOps}
          onSelection={(selection) => {
            selectionRef.current = selection;
            if (focused) void api.focusFrame(summary.id, focused, selection).catch(() => {});
          }}
        />
      ) : kind === "canvas" && mode === "document" ? (
          doc ? (
            <Suspense fallback={<div className={styles.fill} />}>
              <CanvasBoard key={viewing ?? "current"} content={doc.content} title={shown.title} readOnly={viewing !== null} onSave={saveCanvas} flushing={flushCanvas} />
            </Suspense>
          ) : (
            <div className={styles.fill} />
          )
        ) : kind === "site" && mode === "document" ? (
          doc ? <SiteView id={summary.key ?? summary.id} revision={shown.revision} latest={viewing === null} content={doc.content} title={shown.title} /> : <div className={styles.fill} />
        ) : kind === "html" && mode === "document" ? (
          doc ? (
            <div style={{ height: "100%" }}>
              <HtmlEditor
                key={viewing ?? "current"}
                fill
                readOnly={viewing !== null}
                content={doc.content}
                width={0}
                height={0}
                title={shown.title}
                selected={pageSelection}
                onSelect={(s) => setPageSelection(s?.path ?? null)}
                onSave={savePage}
              />
            </div>
          ) : (
            <div className={styles.fill} />
          )
        ) : mode === "changes" ? (
          <div className={styles.scroller}>
            <div className={styles.paper}>{doc && <Changes doc={doc} before={shown.revision === 1 ? "first" : revisions && (earlier === null || before.isError) ? "gone" : before.data} />}</div>
          </div>
        ) : doc ? (
          <Suspense fallback={<div className={styles.fill} />}>
            <ArtifactDoc content={doc.content} title={shown.title} onToggleTask={viewing === null ? tickTask : undefined} />
          </Suspense>
        ) : (
          <div className={styles.fill} />
        )}
        </div>
        {history && !draft && <History revisions={revisions} shown={shown.revision} current={latest.revision} mode={mode} onMode={setMode} onShow={show} onClose={closeHistory} />}
      </div>
    </article>
  );
}

/** Copies what the user had of a save that was not made. */
function CopyVersion({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  // Another refusal, another version.
  useEffect(() => setCopied(false), [text]);
  return (
    <button type="button" className="btn btn-link" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>
      {copied ? "Copied" : "Copy your version"}
    </button>
  );
}

/** Changes that waited for artifacts deleted meanwhile, on whatever page the user is. */
export function GoneNotices() {
  const { gone, dismiss } = useGoneSaves();
  return gone.map((g) => (
    <p key={g.id} className={styles.notice} role="alert">
      <span>“{g.title}” was deleted before your last changes to it were saved.</span>
      {g.version !== null && <CopyVersion text={g.version} />}
      <button type="button" className="btn btn-link" onClick={() => dismiss(g.id)}>
        Dismiss
      </button>
    </p>
  ));
}

/** The kept revisions, newest first; one is on show. */
function History({
  revisions,
  shown,
  current,
  mode,
  onMode,
  onShow,
  onClose,
}: {
  revisions: ArtifactRevision[] | undefined;
  shown: number;
  current: number;
  /** The revision on show as it is, or as what it changed. */
  mode: "document" | "changes";
  onMode: (mode: "document" | "changes") => void;
  onShow: (revision: number) => void;
  onClose: () => void;
}) {
  return (
    <aside className={styles.historyPanel} aria-label="History">
      <Inspector>
        <div className={styles.historyTop}>
          <h3>Version history</h3>
          <IconButton label="Close history" onClick={onClose}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
        <div className={`st-view-switch ${styles.show}`} role="radiogroup" aria-label="Show">
          <button type="button" role="radio" aria-checked={mode === "document"} onClick={() => onMode("document")}>
            Document
          </button>
          <button type="button" role="radio" aria-checked={mode === "changes"} onClick={() => onMode("changes")}>
            Changes
          </button>
        </div>
        <ol className={styles.revisions}>
          {revisions?.map((r, i) => (
            <li key={r.revision}>
              <button type="button" className={`st-linked ${styles.rev}`} aria-current={r.revision === shown || undefined} onClick={() => onShow(r.revision)}>
                <span className={styles.revName}>
                  Revision {r.revision}
                  {r.revision === current && <small>Current</small>}
                  {(revisions[i + 1] ?? revisions[i - 1] ?? r).kind !== r.kind && <small>{KIND[r.kind]}</small>}
                </span>
                <span className={styles.revWhen} title={new Date(r.createdAt).toLocaleString()}>
                  {since(r.createdAt)}
                </span>
                <span className={styles.revBy}>
                  by {by(r)}
                  {r.note ? `: ${r.note}` : ""}
                </span>
                {r.revision === shown && <Check aria-hidden="true" className={styles.revCheck} />}
              </button>
            </li>
          ))}
        </ol>
        {revisions && revisions.length > 0 && revisions.at(-1)!.revision > 1 && <small>Earlier revisions are no longer kept.</small>}
      </Inspector>
    </aside>
  );
}

/** What a revision changed: its text against the revision before it, line by line. */
function Changes({ doc, before }: { doc: Artifact; before: Artifact | "first" | "gone" | undefined }) {
  // A design's changes are drawn, frame by frame; its text stays a click away.
  const [source, setSource] = useState(false);
  // Only against another board: what it was before it became a design has no frames to draw.
  const drawn = doc.kind === "design" && (before === "first" || (typeof before === "object" && before.kind === "design"));
  if (drawn && !source) {
    return (
      <>
        <div className={styles.sourceBar}>
          <button type="button" className="btn" onClick={() => setSource(true)}>
            Show the text diff
          </button>
        </div>
        <DesignChanges before={before === "first" ? '{"frames":[]}' : before.content} after={doc.content} against={before === "first" ? null : before.revision} />
      </>
    );
  }
  return (
    <>
      {drawn && source && (
        <div className={styles.sourceBar}>
          <button type="button" className="btn" onClick={() => setSource(false)}>
            Show the frames
          </button>
        </div>
      )}
      <TextChanges doc={doc} before={before} />
    </>
  );
}

function TextChanges({ doc, before }: { doc: Artifact; before: Artifact | "first" | "gone" | undefined }) {
  const old = before === "first" ? "" : typeof before === "object" ? before.content : null;
  const diff = useMemo(() => (old === null ? null : diffLines(old, doc.content)), [old, doc.content]);
  if (before === "gone") return <p className={styles.quiet}>The revision before this one is no longer kept, so there is nothing to compare it with.</p>;
  if (!diff) return null;
  const { added, removed } = diffCounts(diff);
  const rekinded = typeof before === "object" && before.kind !== doc.kind ? before.kind : null;
  const retitled = typeof before === "object" && before.title !== doc.title ? before.title : null;
  return (
    <div className={styles.changes}>
      <p className={styles.tally}>
        {before === "first" ? (
          `The first revision: ${lines(added)}.`
        ) : added + removed === 0 ? (
          retitled === null && rekinded === null ? "Nothing changed." : "The text is the same."
        ) : (
          <>
            <span className={styles.plus}>{lines(added)} added</span>, <span className={styles.minus}>{lines(removed)} removed</span>, against revision {typeof before === "object" ? before.revision : doc.revision - 1}.
          </>
        )}
      </p>
      {rekinded !== null && (
        <p className={styles.tally}>
          Kind: <span className={styles.minus}>{KIND[rekinded]}</span> became <span className={styles.plus}>{KIND[doc.kind]}</span>.
        </p>
      )}
      {retitled !== null && (
        <p className={styles.tally}>
          Title: <span className={styles.minus}>{retitled}</span> became <span className={styles.plus}>{doc.title}</span>.
        </p>
      )}
      {added + removed > 0 && (
        <div className={styles.diff} role="group" aria-label="Changed lines">
          {foldDiff(diff).map((part, i) =>
            "skipped" in part ? (
              <div key={i} className={styles.fold}>
                {lines(part.skipped)} unchanged
              </div>
            ) : (
              part.lines.map((line, j) => (
                <div key={`${i}:${j}`} className={styles.line} data-kind={line.kind}>
                  <span className={styles.sign} aria-hidden="true">
                    {line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}
                  </span>
                  <span className={styles.text}>
                    {line.kind !== "same" && <span className="visually-hidden">{line.kind === "add" ? "Added: " : "Removed: "}</span>}
                    {line.text || " "}
                  </span>
                </div>
              ))
            ),
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The item panel's Artifacts field: the artifacts attached to the item, then the ones it points to with an artifact ref
 * (which may be in another project, and can be unlinked here); nothing when there are none.
 */
export function ArtifactList({
  projectId,
  itemId,
  refs,
  onOpen,
  onUnlink,
}: {
  projectId: string;
  itemId: string;
  refs: Ref[];
  onOpen: (projectId: string, artifact: string) => void;
  onUnlink: (ref: Ref) => void;
}) {
  const artifacts = useItemArtifacts(projectId, itemId).data ?? [];
  const attached = new Set(artifacts.map((a) => a.id));
  const linked = refs.filter((r) => r.type === "artifact" && !attached.has(r.target));
  if (artifacts.length === 0 && linked.length === 0) return null;
  return (
    <section className={styles.field} aria-label="Artifacts">
      <div className="label">Artifacts</div>
      <ul className={styles.fieldList}>
        {artifacts.map((a) => {
          const Icon = ICON[a.kind];
          return (
            <li key={a.id}>
              <button type="button" className={styles.fieldRow} onClick={() => onOpen(a.projectId, a.key ?? a.id)} title={`Revision ${a.revision}, by ${by(a)}`}>
                <Icon size={14} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
                {a.key && <span className={`mono-sm ${styles.fieldMeta}`}>{a.key}</span>}
                <span className={styles.fieldName}>{a.title}</span>
                <span className={styles.fieldMeta}>{since(a.updatedAt)}</span>
              </button>
            </li>
          );
        })}
        {linked.map((ref) => {
          const a = ref.artifact;
          const Icon = a ? ICON[a.kind] : FileText;
          return (
            <li key={ref.id} className={styles.linked}>
              {a ? (
                <button type="button" className={styles.fieldRow} onClick={() => onOpen(a.projectId, a.key ?? a.id)} title={`${KIND[a.kind]}, linked to this item${ref.label ? `: ${ref.label}` : ""}`}>
                  <Icon size={14} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
                  {a.key && <span className={`mono-sm ${styles.fieldMeta}`}>{a.key}</span>}
                  <span className={styles.fieldName}>{a.title}</span>
                  <span className={styles.fieldMeta}>{ref.label ?? "linked"}</span>
                </button>
              ) : (
                <span className={`${styles.fieldRow} ${styles.gone}`} title={`Artifact ${ref.target} is not on this machine: it was deleted, or this link came with a board file from another one`}>
                  <Icon size={14} strokeWidth={1.5} className={styles.icon} aria-hidden="true" />
                  <span className={styles.fieldName}>{ref.label || "Artifact"}</span>
                  <span className={styles.fieldMeta}>not on this machine</span>
                </span>
              )}
              <button type="button" className={styles.unlink} aria-label={`Unlink ${a?.key ?? "the missing artifact"}`} title="Unlink" onClick={() => onUnlink(ref)}>
                <X size={14} strokeWidth={1.5} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
