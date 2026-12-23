import type { Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { remarkHtmlAsText, remarkKeys } from "./components/Markdown";
import { remarkCallouts } from "./doc";

/** How a document's markdown is read, on its page and on paper alike. */

/** What the default sanitizing allows, plus a callout's mark on its quote. Highlighting runs after it, on clean text. */
const SCHEMA = { ...defaultSchema, attributes: { ...defaultSchema.attributes, blockquote: [...(defaultSchema.attributes?.blockquote ?? []), "dataCallout"] } };
export const DOC_PLUGINS: Pick<Options, "remarkPlugins" | "rehypePlugins"> = {
  remarkPlugins: [remarkGfm, remarkHtmlAsText, remarkCallouts, remarkKeys],
  rehypePlugins: [[rehypeSanitize, SCHEMA], [rehypeHighlight, { plainText: ["mermaid"] }]],
};
export const CALLOUT_NAME: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };

export function textOf(node: unknown): string {
  const n = node as { value?: string; children?: unknown[] } | undefined;
  if (!n) return "";
  if (typeof n.value === "string") return n.value;
  return (n.children ?? []).map(textOf).join("");
}

/** The language a code block names, from the `<code>` in its `<pre>`. */
export function codeLanguage(node: unknown): string | null {
  const code = node as { tagName?: string; properties?: { className?: unknown } } | undefined;
  const classes = code?.tagName === "code" && Array.isArray(code.properties?.className) ? (code.properties.className as string[]) : [];
  return classes.find((c) => c.startsWith("language-"))?.slice("language-".length) ?? null;
}
