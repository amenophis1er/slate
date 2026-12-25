import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { hrefOf, keyTarget, navigate } from "../url";
import styles from "./Markdown.module.css";

/** The little of mdast these plugins touch. */
interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

/** How a key link stands in the markdown until it is drawn: `#key:SLT-42`. */
export const KEY_LINK = "#key:";
const KEY = /\b([A-Z]{2,5}-[AI]?\d{1,9})\b/g;

/**
 * Item keys (`SLT-42`), artifact keys (`SLT-A3`) and issue keys (`SLT-I3`) in text become links, when their project is one the page knows.
 * Text already in a link, and code, is left alone.
 */
export function remarkKeys() {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === "link" || node.type === "linkReference") return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child);
        return [child];
      }
      const out: MdNode[] = [];
      let at = 0;
      for (const m of child.value.matchAll(KEY)) {
        if (!keyTarget(m[1]!)) continue;
        if (m.index > at) out.push({ type: "text", value: child.value.slice(at, m.index) });
        out.push({ type: "link", url: `${KEY_LINK}${m[1]}`, children: [{ type: "text", value: m[1]! }] });
        at = m.index + m[0].length;
      }
      if (out.length === 0) return [child];
      if (at < child.value.length) out.push({ type: "text", value: child.value.slice(at) });
      return out;
    });
  };
  return (tree: MdNode) => walk(tree);
}

/**
 * A key link as drawn: it opens the item, the artifact or the issue in the page (a new tab with a modifier key, as any link).
 * Null for an `href` that is not one, so an `a` renderer can fall back to its own.
 */
export function keyLink(href: string | undefined, children: ReactNode): ReactNode | null {
  if (!href?.startsWith(KEY_LINK)) return null;
  const key = href.slice(KEY_LINK.length);
  const target = keyTarget(key);
  if (!target) return children;
  return (
    <a
      href={hrefOf(target)}
      title={key.includes("-A") ? `Open the artifact ${key}` : key.includes("-I") ? `Open the issue ${key}` : `Open ${key}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(target);
      }}
    >
      {children}
    </a>
  );
}

const LINKS: Components = { a: ({ node: _, href, children, ...props }) => keyLink(href, children) ?? <a {...props} href={href} target="_blank" rel="noreferrer">{children}</a> };

/**
 * Raw HTML is never rendered, but react-markdown drops it silently, so `sideora-<topic>` read as `sideora-`. Shown as
 * the text it is instead.
 */
export function remarkHtmlAsText() {
  const walk = (node: MdNode) => {
    if (node.type === "html") node.type = "text";
    node.children?.forEach(walk);
  };
  return (tree: MdNode) => walk(tree);
}

/** A line break inside a paragraph is kept (a `<br>`), as for text written line by line rather than as markdown. */
function remarkBreaks() {
  const walk = (node: MdNode) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value?.includes("\n")) {
        walk(child);
        return [child];
      }
      return child.value.split(/\r?\n/).flatMap((part, i): MdNode[] => [...(i > 0 ? [{ type: "break" }] : []), ...(part ? [{ type: "text", value: part }] : [])]);
    });
  };
  return (tree: MdNode) => walk(tree);
}

/**
 * Markdown rendered with GFM and sanitized: no raw HTML reaches the page (it shows as text). `components` replaces
 * elements; links open in a new tab by default. `breaks` keeps single line breaks.
 */
export function Markdown({ source, components, className, breaks = false }: { source: string; components?: Components; className?: string; breaks?: boolean }) {
  return (
    <div className={`slate-island ${styles.prose}${className ? ` ${className}` : ""}`}>
      <ReactMarkdown remarkPlugins={breaks ? [remarkGfm, remarkHtmlAsText, remarkBreaks, remarkKeys] : [remarkGfm, remarkHtmlAsText, remarkKeys]} rehypePlugins={[rehypeSanitize]} components={{ ...LINKS, ...components }}>
        {source}
      </ReactMarkdown>
    </div>
  );
}

/** The class of the shared prose styles, for a renderer that builds on them. */
export const PROSE = styles.prose;

/** An image is a request to whatever address the report names, made by opening it: in what other programs wrote it stays a link. */
export const INERT: Components = {
  img: ({ src, alt }: { src?: unknown; alt?: string | undefined }) =>
    typeof src === "string" && src ? (
      <a href={src} target="_blank" rel="noreferrer">
        {alt || "image"}
      </a>
    ) : (
      <>{alt}</>
    ),
};
