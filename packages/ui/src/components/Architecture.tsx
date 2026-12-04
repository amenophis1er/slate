import { X } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Components } from "react-markdown";
import type { ArchitectureView, Board } from "../api";
import { type DocLink, pathLabel, resolveDocLink } from "../architecture";
import { api } from "../api";
import { useArchitectureStatus, useArchitectureView, useTouch } from "../queries";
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

  return (
    <div className={styles.architecture}>
      <div className={styles.top}>
        {views.length + (hasModel ? 1 : 0) > 1 && (
          <div className={styles.segmented} role="tablist" aria-label="Architecture view">
            {views.map((v) => (
              <button key={v.name} type="button" role="tab" aria-selected={!touching && v.name === current.name} onClick={() => onName(v.name)}>
                {v.title}
              </button>
            ))}
            {hasModel && (
              <button type="button" role="tab" aria-selected={touching} onClick={() => onName(TOUCH_VIEW)}>
                Touched by milestone
              </button>
            )}
          </div>
        )}
        {!touching && (
          <span className="caption">
            <span className="mono-sm">{current.file}</span> · Updated {stamp(current.mtime, true)}
          </span>
        )}
      </div>
      {status.data?.components === "behind" && (
        <p className="caption">
          The component descriptions are behind the code; <span className="mono-sm">/slate:arch</span> refreshes them.
        </p>
      )}
      {touching && <TouchMap board={board} scope={scope} touch={touch.data} error={touch.error} highlighted={component} onScope={onScope} />}
      <div className={`${styles.body} ${selection ? styles.withPanel : ""}`} hidden={touching}>
        <div className={styles.doc} data-view={current.name}>
          {content.error && <p className="caption">{content.error.message}</p>}
          {content.data !== undefined && <Markdown source={content.data} components={components} className={styles.prose} />}
        </div>
        {selection && <PathPanel selection={selection} root={root} onClose={() => setSelection(null)} />}
      </div>
    </div>
  );
}

/** The paths behind a clicked node or link, each copyable. */
function PathPanel({ selection, root, onClose }: { selection: Selection; root: string; onClose: () => void }) {
  return (
    <aside className={styles.panel} aria-label="Files">
      <header className={styles.panelHeader}>
        <span className="label">Files</span>
        <button type="button" className="btn btn-ghost" aria-label="Close files" title="Close (Esc)" onClick={onClose}>
          <X size={16} strokeWidth={1.5} />
        </button>
      </header>
      {!selection.paths.some((p) => pathLabel(p) === selection.title) && <div className={styles.panelTitle}>{selection.title}</div>}
      <ul className={styles.paths}>
        {selection.paths.map((p) => (
          <li key={pathLabel(p)}>
            <CopyPath text={pathLabel(p)} />
          </li>
        ))}
      </ul>
      <p className={`caption ${styles.root}`}>
        Relative to <span className="mono-sm">{root}</span>
      </p>
    </aside>
  );
}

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
    <div className={styles.path}>
      <code ref={code} className={`mono ${styles.pathText}`}>
        {text}
      </code>
      <button type="button" className={`btn ${styles.copy}`} aria-label={`Copy ${text}`} onClick={() => void copy()}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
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
    <div className={styles.emptyState}>
      <h2>No architecture views yet</h2>
      {!s.supported ? (
        <p className="caption">slate draws the architecture of TypeScript and JavaScript projects: this one has no package.json, tsconfig.json or jsconfig.json.</p>
      ) : s.running ? (
        <p className="caption">Generating the views from the code. This takes a few seconds to a minute.</p>
      ) : (
        <>
          <p className="caption">
            {s.run ? archRunLine(s.run) : "slate generates the system, package and flow views from the code, and keeps them current as you commit."}{" "}
            They are kept in slate&apos;s own copy, outside the repository.
          </p>
          <div>
            <button type="button" className="btn" onClick={generate}>
              Generate
            </button>
          </div>
        </>
      )}
      {error && <p className="caption">{error}</p>}
    </div>
  );
}
