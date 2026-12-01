/**
 * A site: a static web site of several files (a built app's dist, a page with its scripts, styles and images), shown
 * by slate from a path of its own. Its content is JSON, `{"entry": "index.html", "files": {"index.html": "...",
 * "assets/app.js": "...", "logo.png": "data:image/png;base64,..."}}`: a text file is its text, a binary one a base64
 * data: URI. It is stored with a file per line, sorted by path, so two revisions compare file by file.
 */
import { z } from "zod";
import { invalid } from "./errors.js";

/** A site may be larger than other artifacts (a built app with its images), up to this. */
export const MAX_SITE_BYTES = 5 * 1024 * 1024;
export const MAX_SITE_FILES = 500;
/** Fewer of a site's revisions are kept than of other artifacts: each is a whole site. */
export const MAX_SITE_REVISIONS = 10;

/** Files read as text; anything else goes in as a base64 data: URI. */
const TEXT_FILES = new Set(["html", "htm", "css", "js", "mjs", "cjs", "json", "map", "svg", "txt", "md", "xml", "csv", "webmanifest"]);
const FILE_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm", mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf",
};

/** A file from disk as a site keeps it: a text file as its text, any other as a base64 data: URI. */
export function siteFileContent(name: string, bytes: Uint8Array): string {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (name.includes(".") && TEXT_FILES.has(ext)) return new TextDecoder().decode(bytes);
  return `data:${FILE_TYPES[ext] ?? "application/octet-stream"};base64,${Buffer.from(bytes).toString("base64")}`;
}

export interface Site {
  /** The page shown first, and for a path that names no file and no extension (an app's own routes). */
  entry: string;
  files: Record<string, string>;
}

const filePath = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .transform((p) => p.replace(/^\.?\/+/, ""));

/** A file's path, checked: relative, with no `..`, no backslash and no empty part. */
export function sitePath(path: string): string {
  const p = filePath.parse(path);
  if (p.includes("\\") || p.split("/").some((part) => part === "" || part === "." || part === "..") || /[\u0000-\u001f]/.test(p)) {
    throw invalid(`'${path}' is not a file path of a site: give a relative path such as assets/app.js`);
  }
  return p;
}

const siteSchema = z.object({ entry: z.string().optional(), files: z.record(z.string(), z.string()) });

export function parseSite(content: string): Site {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw invalid(`a site's content is JSON: {"entry": "index.html", "files": {"index.html": "<!doctype html>..."}}`);
  }
  const parsed = siteSchema.safeParse(raw);
  if (!parsed.success) throw invalid(`a site's content is {"entry"?, "files": {path: text or data: URI}}: ${parsed.error.issues[0]?.message ?? "not that shape"}`);
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(parsed.data.files)) files[sitePath(path)] = text;
  if (Object.keys(files).length > MAX_SITE_FILES) throw invalid(`a site has at most ${MAX_SITE_FILES} files`);
  const entry = sitePath(parsed.data.entry ?? (files["index.html"] !== undefined ? "index.html" : (Object.keys(files).find((p) => p.endsWith(".html")) ?? "index.html")));
  if (Object.keys(files).length > 0 && files[entry] === undefined) throw invalid(`the site's entry '${entry}' is not one of its files`);
  return { entry, files };
}

export function serializeSite(site: Site): string {
  const paths = Object.keys(site.files).sort();
  const lines = paths.map((p) => `    ${JSON.stringify(p)}: ${JSON.stringify(site.files[p])}`).join(",\n");
  return `{\n  "entry": ${JSON.stringify(site.entry)},\n  "files": {${lines ? `\n${lines}\n  ` : ""}}\n}\n`;
}

/** One change to a site's files. */
export const siteOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("put_file"), path: z.string().min(1).max(300), content: z.string().describe("The file's text, or a base64 data: URI for a binary file.") }),
  z.object({ op: z.literal("remove_file"), path: z.string().min(1).max(300) }),
  z.object({ op: z.literal("set_entry"), path: z.string().min(1).max(300).describe("The page shown first.") }),
]);
export type SiteOp = z.infer<typeof siteOpSchema>;
export const SITE_OPS: ReadonlySet<string> = new Set(siteOpSchema.options.map((o) => o.shape.op.value));

export function applySiteOps(site: Site, ops: SiteOp[]): Site {
  const out: Site = { entry: site.entry, files: { ...site.files } };
  for (const op of ops) {
    const path = sitePath(op.path);
    if (op.op === "put_file") out.files[path] = op.content;
    else if (op.op === "remove_file") {
      if (out.files[path] === undefined) throw invalid(`the site has no file '${path}'`);
      delete out.files[path];
    } else {
      if (out.files[path] === undefined) throw invalid(`the site has no file '${path}' to show first`);
      out.entry = path;
    }
  }
  if (Object.keys(out.files).length > MAX_SITE_FILES) throw invalid(`a site has at most ${MAX_SITE_FILES} files`);
  if (Object.keys(out.files).length > 0 && out.files[out.entry] === undefined) {
    out.entry = out.files["index.html"] !== undefined ? "index.html" : (Object.keys(out.files).find((p) => p.endsWith(".html")) ?? Object.keys(out.files)[0]!);
  }
  return out;
}

export function describeSiteOps(ops: SiteOp[]): string {
  const put = ops.filter((o) => o.op === "put_file").map((o) => o.path);
  const removed = ops.filter((o) => o.op === "remove_file").map((o) => o.path);
  const parts = [
    put.length ? `Wrote ${put.length > 3 ? `${put.length} files` : put.join(", ")}` : "",
    removed.length ? `Removed ${removed.length > 3 ? `${removed.length} files` : removed.join(", ")}` : "",
    ops.some((o) => o.op === "set_entry") ? "Changed the entry page" : "",
  ].filter(Boolean);
  return parts.join("; ");
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
};

/**
 * The file a request for `path` gets: the file itself, else (for a path with no extension, an app's route) the
 * entry, else null. A data: URI file is given as its bytes, with its own type.
 */
export function siteFile(site: Site, path: string): { path: string; type: string; body: string | Uint8Array } | null {
  const clean = path.replace(/^\/+/, "") || site.entry;
  let found = site.files[clean] !== undefined ? clean : site.files[`${clean.replace(/\/$/, "")}/index.html`] !== undefined ? `${clean.replace(/\/$/, "")}/index.html` : null;
  if (!found && !/\.[a-z0-9]+$/i.test(clean) && site.files[site.entry] !== undefined) found = site.entry;
  if (!found) return null;
  const text = site.files[found]!;
  const ext = /\.([a-z0-9]+)$/i.exec(found)?.[1]?.toLowerCase() ?? "";
  const data = /^data:([^;,]+)?(;base64)?,/.exec(text);
  if (data) {
    const payload = text.slice(data[0].length);
    const body = data[2] ? Uint8Array.from(Buffer.from(payload, "base64")) : decodeURIComponent(payload);
    return { path: found, type: TYPES[ext] ?? data[1] ?? "application/octet-stream", body };
  }
  return { path: found, type: TYPES[ext] ?? "text/plain; charset=utf-8", body: text };
}
