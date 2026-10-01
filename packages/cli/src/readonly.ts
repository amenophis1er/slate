import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Services, Store, createServices } from "@roadboard/core";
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
  path: string;
}

export function activeProjectPaths(db: DatabaseSync): ProjectPath[] {
  return db.prepare("SELECT name, path FROM projects WHERE archived = 0 ORDER BY name").all() as unknown as ProjectPath[];
}

/**
 * Runs `fn` against the core services over a private copy of the database, so
 * the real file is only ever opened read-only (the copy may be migrated freely).
 */
export function withSnapshot<T>(home: string, fn: (services: Services) => T): T {
  const file = dbFile(home);
  if (!existsSync(file)) throw new Error(`no database at ${file}; start roadboard once to create it`);
  const dir = mkdtempSync(path.join(tmpdir(), "roadboard-snapshot-"));
  try {
    const source = openReadOnly(file);
    try {
      source.prepare("VACUUM INTO ?").run(path.join(dir, "roadboard.db"));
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
