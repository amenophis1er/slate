import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { SlateError } from "./errors.js";
import { backfillProjectKeys } from "./keys.js";
import type { EventBus, SlateEvent } from "./events.js";
import { slateHome } from "./paths.js";

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export interface OpenStoreOptions {
  /** Directory holding slate.db. Defaults to $SLATE_HOME or ~/.slate. Ignored when `memory` is set. */
  home?: string;
  memory?: boolean;
  appVersion?: string;
  migrationsDir?: string;
}

export function loadMigrations(dir = DEFAULT_MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .map((file) => /^(\d{4})_([\w-]+)\.sql$/.exec(file))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ version: Number(m[1]), name: m[0].replace(/\.sql$/, ""), sql: readFileSync(path.join(dir, m[0]), "utf8") }))
    .sort((a, b) => a.version - b.version);
}

export class Store {
  readonly db: DatabaseSync;
  readonly path: string | null;
  private depth = 0;
  private pending: SlateEvent[] = [];
  private bus: EventBus | null = null;

  private constructor(db: DatabaseSync, file: string | null) {
    this.db = db;
    this.path = file;
  }

  static open(options: OpenStoreOptions = {}): Store {
    let file: string | null = null;
    let db: DatabaseSync;
    if (options.memory) {
      db = new DatabaseSync(":memory:");
    } else {
      const home = options.home ?? slateHome();
      mkdirSync(home, { recursive: true, mode: 0o700 });
      chmodSync(home, 0o700);
      file = path.join(home, "slate.db");
      db = new DatabaseSync(file);
      chmodSync(file, 0o600);
    }
    try {
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA foreign_keys = ON");
      db.exec("PRAGMA busy_timeout = 5000");
      const store = new Store(db, file);
      store.migrate(loadMigrations(options.migrationsDir), options.appVersion ?? "0.0.0");
      // Keys are suggested in code (see keys.ts), so projects that predate them get theirs here.
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_keys'").get()) backfillProjectKeys(store);
      return store;
    } catch (err) {
      db.close();
      throw err;
    }
  }

  get schemaVersion(): number {
    const hasMeta = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (!hasMeta) return 0;
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
    return row ? Number(row.value) : 0;
  }

  private migrate(migrations: Migration[], appVersion: string): void {
    const current = this.schemaVersion;
    const latest = migrations.at(-1)?.version ?? 0;
    if (current > latest) {
      throw new SlateError(
        "schema_too_new",
        `database schema version ${current} is newer than this slate understands (${latest}); upgrade slate`,
        { schemaVersion: current, supported: latest },
      );
    }
    const pendingMigrations = migrations.filter((m) => m.version > current);
    if (pendingMigrations.length === 0) return;
    let applying = "";
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const m of pendingMigrations) {
        applying = m.name;
        this.db.exec(m.sql);
        this.db
          .prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .run(String(m.version));
      }
      if (current === 0) {
        this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('created_by_version', ?)").run(appVersion);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`migration ${applying} failed: ${message}`, { cause: err });
    }
  }

  attachBus(bus: EventBus): void {
    this.bus = bus;
  }

  /** Runs fn in a transaction. Nested calls join the outer transaction. Events emitted inside are published after commit. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    let result: T;
    try {
      result = fn();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      this.pending = [];
      throw err;
    } finally {
      this.depth = 0;
    }
    const events = this.pending;
    this.pending = [];
    for (const event of events) this.bus?.publish(event);
    return result;
  }

  emit(event: SlateEvent): void {
    if (this.depth > 0) this.pending.push(event);
    else this.bus?.publish(event);
  }

  backup(target: string): void {
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (existsSync(target)) rmSync(target);
    this.db.prepare("VACUUM INTO ?").run(target);
    chmodSync(target, 0o600);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
