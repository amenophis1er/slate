import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export function slateHome(): string {
  const env = process.env.SLATE_HOME;
  return env ? normalizePath(env) : path.join(homedir(), ".slate");
}

export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return path.join(homedir(), p.slice(2));
  return p;
}

/**
 * Absolute, `~`-expanded, symlinks resolved. For a path that does not exist the
 * nearest existing ancestor is resolved and the remainder appended, so a missing
 * path still compares equal to how it would resolve once created.
 */
export function normalizePath(p: string, base = process.cwd()): string {
  const abs = path.resolve(base, expandHome(p));
  let existing = abs;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) return abs;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(realpathSync.native(existing), ...rest);
}

export function isInside(child: string, parent: string): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child.startsWith(prefix);
}

export function ancestors(p: string): string[] {
  const out: string[] = [];
  let current = p;
  for (;;) {
    out.push(current);
    const parent = path.dirname(current);
    if (parent === current) return out;
    current = parent;
  }
}

/** Whether a reference to a project is written as a path (`/src/app`, `~/app`, `../app`, `.`), not as its key, name or id. */
export function isPathRef(ref: string): boolean {
  return path.isAbsolute(ref) || /^(~|\.\.?)([\\/]|$)/.test(ref);
}
