import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Store, createServices, loadMigrations } from "../src/index.js";
import { codeOf, tempDir } from "./helpers.js";

describe("store", () => {
  it("applies migrations and records the schema version", () => {
    const store = Store.open({ memory: true, appVersion: "1.2.3" });
    expect(store.schemaVersion).toBe(loadMigrations().at(-1)!.version);
    const created = store.db.prepare("SELECT value FROM meta WHERE key = 'created_by_version'").get() as { value: string };
    expect(created.value).toBe("1.2.3");
    expect((store.db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys).toBe(1);
    store.close();
  });

  it("creates the home dir 0700, the db file 0600, and uses WAL", () => {
    const home = path.join(tempDir(), "home");
    const store = Store.open({ home });
    expect(statSync(home).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(home, "roadboard.db")).mode & 0o777).toBe(0o600);
    expect((store.db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal");
    expect((store.db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout).toBe(5000);
    store.close();
  });

  it("reopens an existing database without re-running migrations", () => {
    const home = tempDir();
    const first = Store.open({ home });
    createServices(first).workspaces.create({ name: "w", rootPath: home });
    first.close();
    const second = Store.open({ home });
    expect((second.db.prepare("SELECT count(*) AS n FROM workspaces").get() as { n: number }).n).toBe(1);
    second.close();
  });

  it("applies pending migrations in order", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "0001_a.sql"), "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE a (x);");
    writeFileSync(path.join(dir, "0002_b.sql"), "ALTER TABLE a ADD COLUMN y;");
    writeFileSync(path.join(dir, "notes.txt"), "ignored");
    const home = tempDir();
    Store.open({ home, migrationsDir: dir }).close();
    writeFileSync(path.join(dir, "0003_c.sql"), "CREATE TABLE c (z);");
    const store = Store.open({ home, migrationsDir: dir });
    expect(store.schemaVersion).toBe(3);
    expect(store.db.prepare("SELECT name FROM sqlite_master WHERE name IN ('a','c') ORDER BY name").all()).toHaveLength(2);
    store.close();
  });

  it("rolls back every pending migration when one fails", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "0001_a.sql"), "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE a (x);");
    writeFileSync(path.join(dir, "0002_bad.sql"), "THIS IS NOT SQL;");
    const home = tempDir();
    expect(() => Store.open({ home, migrationsDir: dir })).toThrow(/migration 0002_bad failed/);
    const db = new DatabaseSync(path.join(home, "roadboard.db"));
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'a'").get()).toBeUndefined();
    db.close();
  });

  it("refuses a database with a newer schema", () => {
    const home = tempDir();
    Store.open({ home }).close();
    const db = new DatabaseSync(path.join(home, "roadboard.db"));
    db.prepare("UPDATE meta SET value = '999' WHERE key = 'schema_version'").run();
    db.close();
    expect(codeOf(() => Store.open({ home }))).toBe("schema_too_new");
  });

  it("backs up to a 0600 copy that opens with the same data", () => {
    const home = tempDir();
    const store = Store.open({ home });
    createServices(store).workspaces.create({ name: "w", rootPath: home });
    const target = path.join(home, "backups", "copy.db");
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "stale");
    store.backup(target);
    store.close();
    expect(statSync(target).mode & 0o777).toBe(0o600);
    const copy = new DatabaseSync(target);
    expect((copy.prepare("SELECT name FROM workspaces").get() as { name: string }).name).toBe("w");
    copy.close();
  });

  it("publishes events only after commit and drops them on rollback", () => {
    const store = Store.open({ memory: true });
    const services = createServices(store);
    const seen: string[] = [];
    services.events.subscribe((e) => seen.push(e.type));
    const root = tempDir();
    store.tx(() => {
      services.workspaces.create({ name: "a", rootPath: root });
      expect(seen).toEqual([]);
    });
    expect(seen).toEqual(["workspace.created"]);
    seen.length = 0;
    const other = tempDir();
    expect(() =>
      store.tx(() => {
        services.workspaces.create({ name: "b", rootPath: other });
        throw new Error("abort");
      }),
    ).toThrow("abort");
    expect(seen).toEqual([]);
    expect(services.workspaces.list().map((w) => w.name)).toEqual(["a"]);
    store.close();
  });
});
