import { X } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Components } from "react-markdown";
import type { ArchitectureView, Board } from "../api";
import { type DocLink, nodeLabel, pathLabel, resolveDocLink } from "../architecture";
import { renderDiagram } from "../mermaid";
import { useArchitectureView, useTouch } from "../queries";
import { useTheme } from "../theme";
import { stamp } from "../time";
import { TOUCH_VIEW, type TouchScope, scopeFrom } from "../touch";
import styles from "./Architecture.module.css";
import { Markdown } from "./Markdown";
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
  const [selection, setSelection] = useState<Selection | null>(null);
  const names = useMemo(() => views.map((v) => v.name), [views]);

  useEffect(() => setSelection(null), [current.name, projectId]);
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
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

/** A node's label as read, its line breaks (`<br/>` in the source) as spaces. */
function labelOf(a: Element): string {
  const copy = a.cloneNode(true) as Element;
  for (const br of copy.querySelectorAll("br")) br.replaceWith(" ");
  return nodeLabel(copy.textContent ?? "");
}

/** A Mermaid block, drawn once mermaid has loaded, at its natural size (wide diagrams scroll sideways). */
function Diagram({ source, onLink }: { source: string; onLink: (href: string, title: string) => boolean }) {
  const { dark } = useTheme();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    renderDiagram(source, dark).then(
      (out) => {
        if (!live) return;
        setSvg(out);
        setError(null);
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [source, dark]);

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector("svg");
    if (!el) return;
    // Natural size rather than squeezed to the column: mermaid writes it as max-width.
    const natural = el.style.maxWidth;
    if (natural) {
      el.style.width = natural;
      el.style.maxWidth = "none";
    }
    for (const a of el.querySelectorAll("a")) a.setAttribute("aria-label", labelOf(a));
  }, [svg]);

  if (error) {
    return (
      <div className={styles.diagramError}>
        <p className="caption">Diagram did not render: {error}</p>
        <pre>{source}</pre>
      </div>
    );
  }
  // Nodes with a `click` line are links: intercepted, so they open the side panel instead of navigating.
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as Element).closest("a");
    if (!a || !e.currentTarget.contains(a)) return;
    const href = a.getAttribute("href") ?? a.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    e.preventDefault();
    if (href && !onLink(href, labelOf(a))) window.open(href, "_blank", "noopener");
  };
  return <div ref={box} className={styles.diagram} data-diagram="" onClick={onClick} dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />;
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
