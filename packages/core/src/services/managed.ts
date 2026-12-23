/**
 * The folders slate makes for projects without a repository (`projects.no_repository`): $SLATE_HOME/projects/<id>, so
 * `projects.path` always names a folder. slate writes nothing in them; what is there is the user's, so a folder is only
 * ever removed empty.
 */
import { existsSync, mkdirSync, rmdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { nanoid } from "nanoid";
import { invalid } from "../errors.js";
import { isInside, normalizePath } from "../paths.js";
import type { Store } from "../store.js";

/** Where they are: `projects` beside slate.db, or a temporary directory for a store in memory (made when first needed). */
export function managedRootOf(store: Store): string {
  return store.path ? path.join(path.dirname(store.path), "projects") : path.join(os.tmpdir(), `slate-projects-${nanoid(6)}`);
}

/** Makes the folder of project `id` and returns its path. */
export function makeManagedFolder(root: string, id: string): string {
  const dir = path.join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return normalizePath(dir);
}

/** Removes the folder if it is empty (rmdir refuses otherwise); returns it when it stays, null when it is gone. */
export function dropManagedFolder(dir: string): string | null {
  try {
    rmdirSync(dir);
  } catch {
    if (existsSync(dir)) return dir;
  }
  return null;
}

/** A folder the user names for a repository is theirs, never one of slate's. */
export function requireOutsideManaged(root: string, dir: string): void {
  if (isInside(dir, normalizePath(root))) throw invalid(`${dir} is in the folder slate keeps for projects without a repository; a repository must be outside it`, { path: dir });
}
