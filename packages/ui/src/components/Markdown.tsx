import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import styles from "./Markdown.module.css";

const LINKS: Components = { a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> };

/** The little of mdast these plugins touch. */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
}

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
    <div className={className ? `${styles.prose} ${className}` : styles.prose}>
      <ReactMarkdown remarkPlugins={breaks ? [remarkGfm, remarkHtmlAsText, remarkBreaks] : [remarkGfm, remarkHtmlAsText]} rehypePlugins={[rehypeSanitize]} components={{ ...LINKS, ...components }}>
        {source}
      </ReactMarkdown>
    </div>
  );
}

/** The class of the shared prose styles, for a renderer that builds on them. */
export const PROSE = styles.prose;
