import ReactMarkdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import styles from "./Markdown.module.css";

const LINKS: Components = { a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> };

/** Markdown rendered with GFM and sanitized: no raw HTML reaches the page. `components` replaces elements; links open in a new tab by default. */
export function Markdown({ source, components, className }: { source: string; components?: Components; className?: string }) {
  return (
    <div className={className ? `${styles.prose} ${className}` : styles.prose}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} components={{ ...LINKS, ...components }}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
