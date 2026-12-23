import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Services, Store, createServices } from "@slate/core";
import { dbFile } from "./local.js";

// Direct database access for when no server runs (SPEC section 4): `export` and `doctor` only, never writing.

export function openReadOnly(file: string): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true });
}

export function schemaVersionOf(db: DatabaseSync): number {
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
  if (!hasMeta) return 0;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
  return row ? Number(row.value) : 0;
}

/** The schema version of the database in `home`, or null when there is none. */
export function readSchemaVersion(home: string): number | null {
  const file = dbFile(home);
  if (!existsSync(file)) return null;
  const db = openReadOnly(file);
  try {
    return schemaVersionOf(db);
  } finally {
    db.close();
  }
}

export interface ProjectPath {
  name: string;
  /** null before a key was given, or in a database older than keys. */
  key: string | null;
  path: string;
  /** The project's workspace: when its folder is gone too, it is the workspace that moved. */
  workspace?: { name: string; rootPath: string };
}

/** Projects with a repository, not archived: the folder slate keeps for one without is not checked. */
export function activeProjectPaths(db: DatabaseSync): ProjectPath[] {
  const columns = new Set((db.prepare("SELECT name FROM pragma_table_info('projects')").all() as { name: string }[]).map((c) => c.name));
  const rows = db
    .prepare(
      `SELECT p.name, ${columns.has("key") ? "p.key" : "NULL AS key"} AS key, p.path, w.name AS ws, w.root_path AS root FROM projects p JOIN workspaces w ON w.id = p.workspace_id WHERE p.archived = 0${columns.has("no_repository") ? " AND p.no_repository = 0" : ""} ORDER BY p.name`,
    )
    .all() as unknown as { name: string; key: string | null; path: string; ws: string; root: string }[];
  return rows.map((r) => ({ name: r.name, key: r.key, path: r.path, workspace: { name: r.ws, rootPath: r.root } }));
}

/**
 * Runs `fn` against the core services over a private copy of the database, so
 * the real file is only ever opened read-only (the copy may be migrated freely).
 */
export function withSnapshot<T>(home: string, fn: (services: Services) => T): T {
  const file = dbFile(home);
  if (!existsSync(file)) throw new Error(`no database at ${file}; start slate once to create it`);
  const dir = mkdtempSync(path.join(tmpdir(), "slate-snapshot-"));
  try {
    const source = openReadOnly(file);
    try {
      source.prepare("VACUUM INTO ?").run(path.join(dir, "slate.db"));
    } finally {
      source.close();
    }
    const store = Store.open({ home: dir });
    try {
      return fn(createServices(store));
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
