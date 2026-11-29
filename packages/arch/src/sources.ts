import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Repository-relative POSIX path. */
export type RelPath = string;

/** `*` within a segment, `**` across segments, `?` one character. Enough for the configs here. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(path: RelPath, globs: readonly string[]): boolean {
  return globs.some((g) => globToRegExp(g).test(path));
}

/** Files matching any glob and no ignore glob, sorted. */
export function listFiles(root: string, globs: readonly string[], ignore: readonly string[]): RelPath[] {
  const found = new Set<RelPath>();
  // node_modules is never walked unless a glob names it: dependencies are not the repository's modules
  const exclude = (p: string) => /(^|[\\/])node_modules$/.test(p);
  for (const g of globs) for (const f of globSync(g, { cwd: root, ...(g.includes("node_modules") ? {} : { exclude }) })) found.add(f.split("\\").join("/"));
  return [...found].filter((f) => !matchesAny(f, ignore)).sort();
}

export function hashFile(root: string, file: RelPath): string {
  return createHash("sha256").update(readFileSync(join(root, file))).digest("hex").slice(0, 16);
}

export function hashFiles(root: string, files: readonly RelPath[]): Record<RelPath, string> {
  const out: Record<RelPath, string> = {};
  for (const f of [...files].sort()) out[f] = hashFile(root, f);
  return out;
}

/** One hash over a set of per-file hashes; order-independent because the paths are sorted. */
export function aggregateHash(files: Record<RelPath, string>): string {
  const h = createHash("sha256");
  for (const f of Object.keys(files).sort()) h.update(`${f}\0${files[f]}\n`);
  return h.digest("hex");
}

/**
 * The last commit touching the sources. It is informational (the content hash decides staleness)
 * and, unlike HEAD, does not move when unrelated files are committed, so regenerating stays a no-op.
 */
export function lastCommit(root: string, globs: readonly string[], ignore: readonly string[]): string | null {
  try {
    const specs = [...globs.map((g) => `:(glob)${g}`), ...ignore.map((g) => `:(glob,exclude)${g}`)];
    const out = execFileSync("git", ["-C", root, "log", "-1", "--format=%H", "--", ...specs], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export interface SourceDiff {
  added: RelPath[];
  removed: RelPath[];
  changed: RelPath[];
}

export function diffSources(recorded: Record<RelPath, string>, current: Record<RelPath, string>): SourceDiff {
  const added = Object.keys(current).filter((f) => !(f in recorded)).sort();
  const removed = Object.keys(recorded).filter((f) => !(f in current)).sort();
  const changed = Object.keys(current).filter((f) => f in recorded && recorded[f] !== current[f]).sort();
  return { added, removed, changed };
}

export function describeDiff(d: SourceDiff, limit = 10): string {
  const parts = [
    ...d.changed.map((f) => `${f} (changed)`),
    ...d.added.map((f) => `${f} (added)`),
    ...d.removed.map((f) => `${f} (removed)`),
  ];
  const shown = parts.slice(0, limit).join(", ");
  return parts.length > limit ? `${shown}, and ${parts.length - limit} more` : shown;
}
