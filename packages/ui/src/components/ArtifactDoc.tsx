import { Check, Copy } from "lucide-react";
import { type ReactNode, createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { type OutlineEntry, firstLine, looksLikeMermaid, outlineOf, remarkCallouts, slug } from "../doc";
import styles from "./ArtifactDoc.module.css";
import { Diagram } from "./Diagram";
import { PROSE, keyLink, remarkHtmlAsText, remarkKeys } from "./Markdown";

/** What the default sanitizing allows, plus a callout's mark on its quote. Highlighting runs after it, on clean text. */
const SCHEMA = { ...defaultSchema, attributes: { ...defaultSchema.attributes, blockquote: [...(defaultSchema.attributes?.blockquote ?? []), "dataCallout"] } };
const CALLOUT_NAME: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };

/** The source line of the task item a checkbox belongs to. */
const TaskLine = createContext<number | null>(null);

function textOf(node: unknown): string {
  const n = node as { value?: string; children?: unknown[] } | undefined;
  if (!n) return "";
  if (typeof n.value === "string") return n.value;
  return (n.children ?? []).map(textOf).join("");
}

/** A code block with its language and a button to copy it. */
function Code({ lang, text, children }: { lang: string | null; text: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.code}>
      <div className={styles.codeBar}>
        <span className="mono-sm">{lang ?? "text"}</span>
        <button
          type="button"
          className={styles.copy}
          aria-label="Copy code"
          onClick={() =>
            void navigator.clipboard?.writeText(text.replace(/\n$/, "")).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            })
          }
        >
          {copied ? <Check size={14} strokeWidth={1.5} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.5} aria-hidden="true" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {children}
    </div>
  );
}

interface Props {
  /** The markdown. */
  content: string;
  /** The artifact's title: a first heading that only repeats it is not shown again. */
  title: string;
  /** Ticks or unticks the task on a source line; without it checkboxes only show. */
  onToggleTask?: ((line: number) => void) | undefined;
}

/**
 * A markdown artifact as a document: a sheet of paper in the middle of the room it has, with an outline of its
 * headings beside it when there is space. Mermaid blocks are drawn, code is highlighted and can be copied, GitHub's
 * alerts are callouts, and a task's checkbox ticks the task in the source.
 */
export default function ArtifactDoc({ content, title, onToggleTask }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [here, setHere] = useState<string | null>(null);
  /** While a scroll to a chosen outline entry runs, the time until which the reading position is not recomputed. */
  const chosenUntil = useRef(0);
  const toggle = useRef(onToggleTask);
  toggle.current = onToggleTask;
  const canToggle = onToggleTask !== undefined;
  const opening = firstLine(content);

  const components = useMemo<Components>(
    () => ({
      a: ({ node: _, href, children, ...props }) => {
        const key = keyLink(href, children);
        if (key) return key;
        // A link to a heading scrolls to it; anything else opens beside slate.
        if (href?.startsWith("#")) {
          return (
            <a
              {...props}
              href={href}
              onClick={(e) => {
                e.preventDefault();
                paper.current?.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
              }}
            >
              {children}
            </a>
          );
        }
        return (
          <a {...props} href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
      h1: ({ node, children, ...props }) => (node?.position?.start.line === opening && textOf(node).trim().toLowerCase() === title.trim().toLowerCase() ? null : <h1 {...props}>{children}</h1>),
      pre: ({ node, children, ...props }) => {
        const code = node?.children[0] as { tagName?: string; properties?: { className?: unknown } } | undefined;
        const classes = code?.tagName === "code" && Array.isArray(code.properties?.className) ? (code.properties.className as string[]) : [];
        const lang = classes.find((c) => c.startsWith("language-"))?.slice("language-".length) ?? null;
        if (lang === "mermaid" || (lang === null && looksLikeMermaid(textOf(code)))) return <Diagram source={textOf(code)} onLink={() => false} light />;
        return (
          <Code lang={lang} text={textOf(code)}>
            <pre {...props}>{children}</pre>
          </Code>
        );
      },
      table: ({ node: _, ...props }) => (
        <div className={styles.table}>
          <table {...props} />
        </div>
      ),
      blockquote: ({ node, children, ...props }) => {
        const kind = (node?.properties as { dataCallout?: string } | undefined)?.dataCallout;
        if (!kind) return <blockquote {...props}>{children}</blockquote>;
        return (
          <aside className={styles.callout} data-callout={kind}>
            <p className={styles.calloutName}>{CALLOUT_NAME[kind] ?? kind}</p>
            {children}
          </aside>
        );
      },
      li: ({ node, children, className, ...props }) =>
        className?.includes("task-list-item") ? (
          <li {...props} className={className}>
            <TaskLine.Provider value={node?.position?.start.line ?? null}>{children}</TaskLine.Provider>
          </li>
        ) : (
          <li {...props} className={className}>
            {children}
          </li>
        ),
      input: ({ node: _, ...props }) => <TaskBox {...props} enabled={canToggle} onToggle={(line) => toggle.current?.(line)} />,
    }),
    [opening, title, canToggle],
  );

  // Headings get their ids once drawn, and the outline is read from them.
  useEffect(() => {
    const taken = new Set<string>();
    const found = [...(paper.current?.querySelectorAll<HTMLElement>(":scope > div > :is(h1, h2, h3, h4)") ?? [])].map((el) => {
      el.id = slug(el.textContent ?? "", taken);
      return { id: el.id, depth: Number(el.tagName.slice(1)), text: el.textContent ?? "" };
    });
    setOutline(outlineOf(found));
  }, [content, title]);

  // The outline follows the reading: the last heading above the top third of the view is where the reader is.
  useEffect(() => {
    const box = scroller.current;
    if (!box || outline.length === 0) return;
    const spot = () => {
      // The scroll an outline entry started is on its way to that entry, which stays the place until the reader scrolls.
      if (Date.now() < chosenUntil.current) return;
      const line = box.getBoundingClientRect().top + box.clientHeight / 3;
      let current: string | null = outline[0]!.id;
      for (const entry of outline) {
        const el = paper.current?.querySelector(`[id="${CSS.escape(entry.id)}"]`);
        if (el && el.getBoundingClientRect().top <= line) current = entry.id;
      }
      // At the end of the page the last heading may never reach that line.
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) current = outline.at(-1)!.id;
      setHere(current);
    };
    spot();
    box.addEventListener("scroll", spot, { passive: true });
    return () => box.removeEventListener("scroll", spot);
  }, [outline]);

  const go = (id: string) => {
    chosenUntil.current = Date.now() + 900;
    setHere(id);
    paper.current?.querySelector(`[id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  return (
    <div className={styles.scroller} ref={scroller}>
      <div className={styles.layout} data-outline={outline.length >= 3 || undefined}>
        <div className={`slate-artwork ${styles.paper}`} ref={paper}>
          <div className={`${PROSE} ${styles.doc}`}>
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkHtmlAsText, remarkCallouts, remarkKeys]} rehypePlugins={[[rehypeSanitize, SCHEMA], [rehypeHighlight, { plainText: ["mermaid"] }]]} components={components}>
              {content}
            </ReactMarkdown>
          </div>
        </div>
        {outline.length >= 3 && (
          <nav className={styles.outline} aria-label="Outline">
            <p className="label">On this page</p>
            <ol>
              {outline.map((entry) => (
                <li key={entry.id} data-level={entry.level}>
                  <button type="button" aria-current={here === entry.id ? "location" : undefined} onClick={() => go(entry.id)}>
                    {entry.text}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </div>
    </div>
  );
}

/** A task's checkbox: it ticks the task in the source when the document can be written, and only shows otherwise. */
function TaskBox({ enabled, onToggle, type, checked, disabled: _, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { enabled: boolean; onToggle: (line: number) => void }) {
  const line = useContext(TaskLine);
  if (type !== "checkbox") return <input {...props} type={type} />;
  const live = enabled && line !== null;
  return <input {...props} type="checkbox" checked={checked ?? false} disabled={!live} onChange={() => live && onToggle(line)} />;
}
