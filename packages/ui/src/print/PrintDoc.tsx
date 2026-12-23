import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { firstLine, looksLikeMermaid, slug } from "../doc";
import { CALLOUT_NAME, DOC_PLUGINS, codeLanguage, textOf } from "../docrender";
import { type Drawn, diagramError, drawDiagram } from "../mermaid";
import { keyLink } from "../components/Markdown";
import type { PrintData } from "./data";
import type { Paper } from "./paper";
import { waitFor } from "./ready";

/** A block this short stays on one page; a longer one may go on over the next. */
const WHOLE_LINES = 18;
/** A cell of a table this short is not broken. */
const SHORT_CELL = 16;
const LONG_WORD = /\S{25}/;

function Code({ source, children }: { source: string; children: React.ReactNode }) {
  const lines = source.replace(/\n$/, "").split("\n").length;
  return (
    <pre className="code" data-whole={lines <= WHOLE_LINES || undefined}>
      {children}
    </pre>
  );
}

/** A Mermaid diagram, no larger than the page; one that cannot be drawn is given as its source. */
function Figure({ source, paper }: { source: string; paper: Paper }) {
  const [drawn, setDrawn] = useState<Drawn | string | null>(null);
  useEffect(() => {
    waitFor(drawDiagram(source, false).then(setDrawn, (err: unknown) => setDrawn(diagramError(err))));
  }, [source]);
  if (typeof drawn === "string")
    return (
      <Code source={source}>
        <code>{source}</code>
      </Code>
    );
  if (!drawn) return null;
  // Room is left for the heading it follows.
  const scale = Math.min(1, paper.width / drawn.width, (paper.height * 0.85) / drawn.height);
  return <div className="figure" style={{ width: drawn.width * scale, height: drawn.height * scale }} dangerouslySetInnerHTML={{ __html: drawn.svg }} />;
}

/** A picture, or what it shows when it did not come: slate loads none from the network but the CDNs a project allows. */
function Picture({ src, alt, title }: { src?: string; alt?: string; title?: string }) {
  const [missing, setMissing] = useState(!src);
  if (missing) return <span className="missing">{alt || "Picture"}{src ? <small>{src}</small> : null}</span>;
  return <img src={src} alt={alt ?? ""} title={title} onError={() => setMissing(true)} />;
}

/** A table as wide as the page at most: set smaller when its words do not fit, down to a size that still reads. */
function Table(props: React.TableHTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = ref.current!;
    const room = table.parentElement!.clientWidth;
    // A price or "4 days" stays on its line, which the browser breaks to give a long cell more room.
    // A word longer than any is broken, so that it does not take the room of the other columns.
    for (const cell of table.querySelectorAll<HTMLElement>("td, th")) {
      const text = cell.textContent ?? "";
      if (cell.tagName === "TD" && text.length <= SHORT_CELL) cell.style.whiteSpace = "nowrap";
      if (LONG_WORD.test(text)) cell.style.overflowWrap = "anywhere";
    }
    if (table.scrollWidth <= room) return;
    // A little smaller than the sum says: letters set smaller do not shrink by quite as much.
    table.style.zoom = String(Math.max(0.6, (0.98 * room) / table.scrollWidth));
    // Still too wide: words break rather than run off the paper.
    if (table.getBoundingClientRect().width > room + 1) {
      for (const cell of table.querySelectorAll<HTMLElement>("td")) cell.style.whiteSpace = "";
      table.dataset.tight = "";
    }
  }, []);
  return (
    <div className="table">
      <table {...props} ref={ref} />
    </div>
  );
}

/** A document: typeset pages, a heading with the text it opens, code and tables not cut where they need not be. */
export default function PrintDoc({ data, paper }: { data: PrintData; paper: Paper }) {
  const content = data.content ?? "";
  const opening = firstLine(content);
  const body = useRef<HTMLDivElement>(null);
  const components = useMemo<Components>(
    () => ({
      a: ({ node: _, href, children, ...props }) => keyLink(href, children) ?? <a {...props} href={href}>{children}</a>,
      h1: ({ node, children, ...props }) => (node?.position?.start.line === opening && textOf(node).trim().toLowerCase() === data.title.trim().toLowerCase() ? null : <h1 {...props}>{children}</h1>),
      img: ({ src, alt, title }) => <Picture src={typeof src === "string" ? src : undefined} alt={alt} title={title} />,
      pre: ({ node, children }) => {
        const code = node?.children[0];
        const lang = codeLanguage(code);
        const source = textOf(code);
        if (lang === "mermaid" || (lang === null && looksLikeMermaid(source))) return <Figure source={source} paper={paper} />;
        return <Code source={source}>{children}</Code>;
      },
      table: ({ node: _, ...props }) => <Table {...props} />,
      blockquote: ({ node, children }) => {
        const kind = (node?.properties as { dataCallout?: string } | undefined)?.dataCallout;
        if (!kind) return <blockquote>{children}</blockquote>;
        return (
          <aside className="callout" data-callout={kind}>
            <p className="calloutName">{CALLOUT_NAME[kind] ?? kind}</p>
            {children}
          </aside>
        );
      },
    }),
    [data, opening, paper],
  );
  // Links to a heading lead there in the PDF too.
  useLayoutEffect(() => {
    const taken = new Set<string>();
    for (const el of body.current!.querySelectorAll(":scope > :is(h1, h2, h3, h4)")) el.id = slug(el.textContent ?? "", taken);
  }, []);
  return (
    <main className="doc" style={{ width: paper.width }}>
      <h1 className="title">{data.title}</h1>
      <div ref={body}>
        <ReactMarkdown {...DOC_PLUGINS} components={components}>
          {content}
        </ReactMarkdown>
      </div>
    </main>
  );
}
