import { Boxes, Check, Copy, FileCode2, Flag, type LucideIcon, Network, Workflow, X } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Components } from "react-markdown";
import type { ArchitectureView, Board } from "../api";
import { type DocLink, pathLabel, resolveDocLink } from "../architecture";
import { api } from "../api";
import { useArchitectureStatus, useArchitectureView, useProject, useTouch } from "../queries";
import { Button, IconButton, Inspector, PageSurface, ResourceHeader } from "../vendor/strata";
import "./Artifacts.island.css";
import { archRunLine } from "./ProjectSettings";
import { stamp } from "../time";
import { TOUCH_VIEW, type TouchScope, scopeFrom } from "../touch";
import styles from "./Architecture.module.css";
import { Diagram } from "./Diagram";
import { Markdown, keyLink } from "./Markdown";
import { TouchMap, defaultScope } from "./TouchMap";

type PathLink = Extract<DocLink, { kind: "path" }>;

/** What the side panel shows: the node or link clicked and the paths it stands for. */
interface Selection {
  title: string;
  paths: PathLink[];
}

interface Props {
  projectId: string;
  /** The project's root, so the panel can say where the relative paths start. */
  root: string;
  views: ArchitectureView[];
  name: string | null;
  onName: (name: string) => void;
  /** For the touch map: the project's board (its milestones), the commit index's fingerprint, and the URL's milestone and component. */
  board: Board | undefined;
  commits: string;
  milestone: string | null;
  component: string | null;
  onScope: (scope: TouchScope) => void;
}

/** Text of a hast node, for the source of a ```mermaid block. */
function textOf(node: unknown): string {
  const n = node as { value?: string; children?: unknown[] } | undefined;
  if (!n) return "";
  if (typeof n.value === "string") return n.value;
  return (n.children ?? []).map(textOf).join("");
}

/** The icon of a view's tab, by what its name says it is. */
function viewIcon(name: string): LucideIcon {
  if (name.startsWith("package")) return Boxes;
  if (name.startsWith("flow")) return Workflow;
  return Network;
}

/**
 * The project's docs/architecture views: a picker, then the chosen view's markdown with its Mermaid
 * blocks drawn. A node's `click` link or a `file:line` link in a table opens its path in the side
 * panel; a link to another view switches to it.
 */
export function Architecture({ projectId, root, views, name, onName, board, commits, milestone, component, onScope }: Props) {
  const scope = scopeFrom(milestone, defaultScope(board));
  const touch = useTouch(projectId, scope, commits);
  // The touch map is a segment of its own once the project has an architecture model; a URL naming it shows it regardless.
  const touching = name === TOUCH_VIEW;
  const hasModel = touching || (touch.data ? touch.data.model !== null : false);
  const current = views.find((v) => v.name === name) ?? views[0]!;
  const content = useArchitectureView(projectId, touching ? null : current.name);
  const status = useArchitectureStatus(projectId);
  const [selection, setSelection] = useState<Selection | null>(null);
  const names = useMemo(() => views.map((v) => v.name), [views]);

  useEffect(() => setSelection(null), [current.name, projectId]);
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      // (an expanded diagram takes its own Escape first)
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      e.stopPropagation();
      setSelection(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selection]);

  /** Follows a link of the view; returns false when the browser should (external URLs, anchors). */
  const follow = (href: string, title: string): boolean => {
    const link = resolveDocLink(href, names);
    if (link.kind === "external" || link.kind === "anchor") return false;
    if (link.kind === "view") onName(link.name);
    else setSelection({ title: title || pathLabel(link), paths: [link] });
    return true;
  };
  const followRef = useRef(follow);
  followRef.current = follow;

  const components = useMemo<Components>(
    () => ({
      a: ({ node: _, href, children, ...props }) => {
        const key = keyLink(href, children);
        if (key) return key;
        const external = href ? resolveDocLink(href, names).kind === "external" : false;
        return (
          <a
            {...props}
            href={href}
            {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
            onClick={(e: MouseEvent<HTMLAnchorElement>) => {
              if (!href || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              if (followRef.current(href, e.currentTarget.textContent ?? "")) e.preventDefault();
            }}
          >
            {children}
          </a>
        );
      },
      pre: ({ node, children, ...props }) => {
        const code = node?.children[0] as { tagName?: string; properties?: { className?: unknown } } | undefined;
        const classes = code?.tagName === "code" ? code.properties?.className : undefined;
        if (Array.isArray(classes) && classes.includes("language-mermaid")) {
          return <Diagram source={textOf(code)} onLink={(href, title) => followRef.current(href, title)} />;
        }
        return <pre {...props}>{children}</pre>;
      },
      table: ({ node: _, ...props }) => (
        <div className={styles.tableScroll}>
          <table {...props} />
        </div>
      ),
    }),
    [names],
  );

  const project = useProject(projectId).data;
  const tabs = views.length + (hasModel ? 1 : 0) > 1;
  return (
    <PageSurface kind="resource arch">
      <ResourceHeader title="Architecture" detail={project?.name ?? ""} />
      {tabs && (
        <div className={`st-view-switch ${styles.tabs}`} role="tablist" aria-label="Architecture view">
          {views.map((v) => {
            const Icon = viewIcon(v.name);
            return (
              <button key={v.name} type="button" role="tab" aria-selected={!touching && v.name === current.name} onClick={() => onName(v.name)}>
                <Icon aria-hidden="true" />
                <span>{v.title}</span>
              </button>
            );
          })}
          {hasModel && (
            <button type="button" role="tab" aria-selected={touching} onClick={() => onName(TOUCH_VIEW)}>
              <Flag aria-hidden="true" />
              <span>Touched by milestone</span>
            </button>
          )}
        </div>
      )}
      {!touching && (
        <p className={styles.file}>
          <code>{current.file}</code>
          <small>Updated {stamp(current.mtime, true)}</small>
        </p>
      )}
      {status.data?.components === "behind" && (
        <p className={styles.behind}>
          The component descriptions are behind the code; <code>/slate:arch</code> refreshes them.
        </p>
      )}
      {touching && (
        <div className="slate-island">
          <TouchMap board={board} scope={scope} touch={touch.data} error={touch.error} highlighted={component} onScope={onScope} />
        </div>
      )}
      <div className={selection ? `st-resource-split ${styles.split}` : styles.single} hidden={touching}>
        <div className={`slate-island ${styles.doc}`} data-view={current.name}>
          {content.error && <p className="caption">{content.error.message}</p>}
          {content.data !== undefined && <Markdown source={content.data} components={components} className={styles.prose} />}
        </div>
        {selection && <PathPanel selection={selection} root={root} onClose={() => setSelection(null)} />}
      </div>
    </PageSurface>
  );
}

/** The paths behind a clicked node or link, each copyable. */
function PathPanel({ selection, root, onClose }: { selection: Selection; root: string; onClose: () => void }) {
  const titled = !selection.paths.some((p) => pathLabel(p) === selection.title);
  return (
    <aside className={styles.panel} aria-label="Files">
      <Inspector>
        <div className={styles.panelTop}>
          <small>{titled ? "Component" : "Path"}</small>
          <IconButton label="Close files" title="Close (Esc)" onClick={onClose}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
        {titled && <h2>{selection.title}</h2>}
        <h4>
          Files · {selection.paths.length}
        </h4>
        <ul className={styles.paths}>
          {selection.paths.map((p) => (
            <li key={pathLabel(p)}>
              <CopyPath text={pathLabel(p)} />
            </li>
          ))}
        </ul>
        <p className={styles.root}>
          Relative to <span className="mono-sm">{root}</span>
        </p>
      </Inspector>
    </aside>
  );
}

/** A path, copied by a click; where the clipboard is out of reach, it is selected to copy by hand. */
function CopyPath({ text }: { text: string }): ReactNode {
  const code = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      const el = code.current;
      if (!el) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };
  return (
    <button type="button" className="st-path" aria-label={`Copy ${text}`} title={copied ? "Copied" : "Copy path"} onClick={() => void copy()}>
      <FileCode2 aria-hidden="true" />
      <code ref={code}>{text}</code>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </button>
  );
}

/**
 * The tab of a project with no views yet: they are being generated (the first open asks for them), or the last run says
 * why there are none, with a button to try again.
 */
export function ArchitectureEmpty({ projectId }: { projectId: string }) {
  const status = useArchitectureStatus(projectId);
  const [error, setError] = useState<string | null>(null);
  const s = status.data;
  if (!s) return null;
  const generate = () => {
    setError(null);
    api.generateArchitecture(projectId).then(
      () => status.refetch(),
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  };
  return (
    <PageSurface kind="resource arch">
      <ResourceHeader title="Architecture" detail="No views yet" />
      <div className={styles.emptyState}>
        {!s.supported ? (
          <p>slate draws the architecture of TypeScript and JavaScript projects: this one has no package.json, tsconfig.json or jsconfig.json.</p>
        ) : s.running ? (
          <p>Generating the views from the code. This takes a few seconds to a minute.</p>
        ) : (
          <>
            <p>
              {s.run ? archRunLine(s.run) : "slate generates the system, package and flow views from the code, and keeps them current as you commit."}{" "}
              They are kept in slate&apos;s own copy, outside the repository.
            </p>
            <div>
              <Button tone="primary" onClick={generate}>
                Generate
              </Button>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </PageSurface>
  );
}
