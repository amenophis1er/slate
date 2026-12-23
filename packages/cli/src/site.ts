import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { type Artifact, type Context, type Project, siteFileContent } from "@slate/core";
import { api } from "./http.js";

const SKIP = new Set(["node_modules", ".git", ".DS_Store"]);

/** A folder's files, as a site's `files`: paths relative to it, with `/`; dot files and node_modules left out. */
export function readSite(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      if (SKIP.has(name) || name.startsWith(".")) continue;
      const full = path.join(at, name);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile()) {
        const rel = path.relative(dir, full).split(path.sep).join("/");
        files[rel] = siteFileContent(name, readFileSync(full));
      }
    }
  };
  walk(dir);
  return files;
}

/** Pages that load from the server's root (`src="/assets/..."`): they break under /sites/<key>/; build with a relative base. */
export function rootLinks(files: Record<string, string>): string[] {
  return Object.entries(files)
    // Whole pages only: a fragment (a head snippet to paste into another site) is not loaded here.
    .filter(([p, html]) => /\.html?$/i.test(p) && /<!doctype|<html[\s>]/i.test(html))
    .filter(([, html]) => /\s(?:src|href)=["']\/(?!\/)/i.test(html))
    .map(([p]) => p);
}

const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export interface SitePushOptions {
  dir: string;
  title?: string;
  /** The site artifact to replace (a key or id); else a new one. */
  to?: string;
  /** In the personal space rather than the cwd's project. */
  personal: boolean;
  entry?: string;
}

/**
 * `slate site push <dir>`: a folder (a built app's dist, a few pages) becomes a site artifact, or replaces one, in the
 * cwd's project or the personal space. Each push is a revision.
 */
export async function sitePush(port: number, cwd: string, options: SitePushOptions): Promise<string[]> {
  const dir = path.resolve(cwd, options.dir);
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${options.dir} is not a folder`);
  const files = readSite(dir);
  const count = Object.keys(files).length;
  if (count === 0) throw new Error(`${options.dir} has no files to push`);
  const content = JSON.stringify({ ...(options.entry ? { entry: options.entry } : {}), files });
  const note = `Pushed ${count} files from ${path.basename(dir)}`;
  let artifact: Artifact;
  if (options.to) {
    const current = await api<Artifact>(port, "GET", `/artifacts/${encodeURIComponent(options.to)}`);
    if (current.kind !== "site") throw new Error(`${options.to} is a ${current.kind}, not a site`);
    artifact = await api<Artifact>(port, "PATCH", `/artifacts/${encodeURIComponent(current.id)}`, { expectedKind: "site", content, note, ...(options.title ? { title: options.title } : {}) });
  } else {
    const project = options.personal
      ? (await api<{ project: Project }>(port, "POST", "/personal")).project
      : ((await api<Context>(port, "GET", `/context?cwd=${encodeURIComponent(cwd)}`)).project ?? null);
    if (!project) throw new Error(`${cwd} is not inside a registered project; pass --personal for your personal space`);
    const name = ["dist", "build", "out", "public", "site"].includes(path.basename(dir)) ? path.basename(path.dirname(dir)) : path.basename(dir);
    artifact = await api<Artifact>(port, "POST", `/projects/${project.id}/artifacts`, { kind: "site", title: options.title ?? name, content, note });
  }
  const key = artifact.key ?? artifact.id;
  const project = key.replace(/-A\d+$/, "");
  const lines = [
    `pushed ${count} files (${sizeOf(Buffer.byteLength(content))}) to ${key}, revision ${artifact.revision}: ${artifact.title}`,
    `  http://127.0.0.1:${port}/${project}/artifacts/${key}`,
    `  site: http://127.0.0.1:${port}/sites/${key}/`,
  ];
  const rooted = rootLinks(files);
  if (rooted.length > 0) lines.push(`warning: ${rooted.join(", ")} load from "/" (src="/..."), which is slate's root, not the site's; build with a relative base (Vite: --base ./)`);
  return lines;
}
