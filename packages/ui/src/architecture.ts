/** Where `slate arch` writes a project's views; their links are relative to it. */
export const ARCHITECTURE_DIR = "docs/architecture";

/**
 * What a link in an architecture view points at:
 * - view: another view in the same directory (`packages.md`), shown in the tab;
 * - path: a file or directory of the project, relative to its root, with the line of a `#L22` suffix;
 * - external: an absolute URL, opened in a new tab;
 * - anchor: a `#heading` in the same view, left to the browser.
 */
export type DocLink =
  | { kind: "view"; name: string }
  | { kind: "path"; path: string; line: number | null }
  | { kind: "external"; url: string }
  | { kind: "anchor" };

/** Joins `rel` onto `base` (both `/`-separated) and resolves `.` and `..`; a path above the root keeps its leading `..`. */
export function joinPath(base: string, rel: string): string {
  const out: string[] = [];
  for (const part of [...base.split("/"), ...rel.split("/")]) {
    if (part === "" || part === ".") continue;
    if (part === ".." && out.length > 0 && out.at(-1) !== "..") out.pop();
    else out.push(part);
  }
  const joined = out.join("/");
  return rel.endsWith("/") && joined ? `${joined}/` : joined;
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Classifies a link of a view in `docs/architecture`; `views` are the names of the project's views. */
export function resolveDocLink(href: string, views: readonly string[]): DocLink {
  if (href.startsWith("#")) return { kind: "anchor" };
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return { kind: "external", url: href };
  const hash = href.indexOf("#");
  const rawPath = decode(hash >= 0 ? href.slice(0, hash) : href.split("?")[0]!);
  const fragment = hash >= 0 ? href.slice(hash + 1) : "";
  const path = joinPath(ARCHITECTURE_DIR, rawPath);
  const view = new RegExp(`^${ARCHITECTURE_DIR}/([^/]+)\\.md$`).exec(path);
  if (view && views.includes(view[1]!)) return { kind: "view", name: view[1]! };
  const line = /^L(\d+)/.exec(fragment);
  return { kind: "path", path: path || ".", line: line ? Number(line[1]) : null };
}

/** A path as a developer copies it into an editor or terminal: `src/a.ts:22`. */
export function pathLabel(link: { path: string; line: number | null }): string {
  return link.line ? `${link.path}:${link.line}` : link.path;
}

/** The text of a mermaid node label, one line: mermaid renders `<br/>` as separate lines. */
export function nodeLabel(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
