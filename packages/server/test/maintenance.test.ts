import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, createServices, loadMigrations } from "@slate/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  backupDatabase,
  backupFileName,
  compareVersions,
  createApp,
  createUpdateChecker,
  listBackups,
  lockPath,
  readUpdateCache,
  readUpgradeMarker,
  resolveUiDir,
  start,
  updateCachePath,
  writeUpgradeMarker,
} from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-maint-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

const DAY = 24 * 60 * 60 * 1000;

describe("compareVersions", () => {
  it("orders versions as semver does", () => {
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("v1.2.3", "1.2.4")).toBe(-1);
    expect(compareVersions("1.2.3+build.1", "1.2.3")).toBe(0);
    const rising = ["1.2.2", "1.2.3-0", "1.2.3-alpha", "1.2.3-alpha.1", "1.2.3-alpha.beta", "1.2.3-beta.2", "1.2.3-beta.11", "1.2.3", "1.2.4-rc.1"];
    rising.forEach((a, i) => rising.forEach((b, j) => expect(compareVersions(a, b), `${a} ${b}`).toBe(Math.sign(i - j))));
  });
});

describe("update checker", () => {
  it("checks at most once a day, caches to update-check.json and reports updateAvailable", async () => {
    const home = tempDir();
    let clock = Date.parse("2026-10-01T00:00:00Z");
    let calls = 0;
    let latest: string | null = "0.2.0";
    const fetchLatest = async () => {
      calls++;
      return latest;
    };
    const checker = createUpdateChecker({ home, version: "0.1.0", fetchLatest, now: () => clock });
    expect(checker.status()).toEqual({ latestVersion: null, updateAvailable: false });
    await checker.settled();
    expect(checker.status()).toEqual({ latestVersion: "0.2.0", updateAvailable: true });
    expect(readUpdateCache(home)).toEqual({ checkedAt: "2026-10-01T00:00:00.000Z", latestVersion: "0.2.0" });

    clock += DAY - 1;
    latest = "0.3.0";
    checker.status();
    await checker.settled();
    expect(calls).toBe(1);

    clock += 1;
    checker.status();
    await checker.settled();
    expect(calls).toBe(2);
    expect(checker.status().latestVersion).toBe("0.3.0");

    // A fresh process reuses the cache instead of fetching again.
    const again = createUpdateChecker({ home, version: "0.3.0", fetchLatest, now: () => clock });
    expect(again.status()).toEqual({ latestVersion: "0.3.0", updateAvailable: false });
    await again.settled();
    expect(calls).toBe(2);
  });

  it("swallows fetch errors, keeps the old cache and backs off", async () => {
    const home = tempDir();
    writeFileSync(updateCachePath(home), JSON.stringify({ checkedAt: "2026-01-01T00:00:00.000Z", latestVersion: "0.1.5" }));
    let calls = 0;
    const checker = createUpdateChecker({
      home,
      version: "0.1.0",
      fetchLatest: async () => {
        calls++;
        throw new Error("offline");
      },
      now: () => Date.parse("2026-10-01T00:00:00Z"),
    });
    expect(checker.status()).toEqual({ latestVersion: "0.1.5", updateAvailable: true });
    await checker.settled();
    checker.status();
    await checker.settled();
    expect(calls).toBe(1);
    expect(readUpdateCache(home)?.latestVersion).toBe("0.1.5");
  });

  it("treats an unpublished package (null) as no update", async () => {
    const home = tempDir();
    const checker = createUpdateChecker({ home, version: "0.1.0", fetchLatest: async () => null });
    checker.status();
    await checker.settled();
    expect(checker.status()).toEqual({ latestVersion: null, updateAvailable: false });
  });

  it("is exposed on GET /api/health", async () => {
    const home = tempDir();
    const store = Store.open({ memory: true });
    const updates = createUpdateChecker({ home, version: "1.0.0", fetchLatest: async () => "1.1.0" });
    const app = createApp({ services: createServices(store), port: 4848, version: "1.0.0", updates });
    const headers = { host: "127.0.0.1:4848" };
    expect(await (await app.request("/api/health", { headers })).json()).toMatchObject({ latestVersion: null, updateAvailable: false });
    await updates.settled();
    expect(await (await app.request("/api/health", { headers })).json()).toMatchObject({ latestVersion: "1.1.0", updateAvailable: true });
    store.close();
  });

  it("does not delay server startup", async () => {
    const home = tempDir();
    let release!: () => void;
    const pending = new Promise<string>((resolve) => (release = () => resolve("9.0.0")));
    const server = await start({ home, port: await freePort(), version: "1.0.0", fetchLatest: () => pending });
    if (server.status !== "started") throw new Error("expected start");
    cleanups.push(() => server.close());
    const body = await (await fetch(`${server.url}/api/health`)).json();
    expect(body).toMatchObject({ ok: true, latestVersion: null, updateAvailable: false });
    release();
  });
});

describe("backups", () => {
  it("names backups by version and timestamp and keeps the newest five", () => {
    const home = tempDir();
    const store = Store.open({ home });
    expect(backupFileName("0.1.0", new Date("2026-10-01T12:30:05.123Z"))).toBe("slate-0.1.0-2026-10-01T12-30-05-123Z.db");
    const made: string[] = [];
    for (let i = 0; i < 7; i++) made.push(backupDatabase(store, home, `0.1.${i}`, new Date(Date.UTC(2026, 9, 1, 0, 0, i))));
    store.close();
    writeFileSync(path.join(home, "backups", "notes.txt"), "not a backup");
    expect(listBackups(home)).toEqual(made.slice(2));
    expect(existsSync(made[0]!)).toBe(false);
    expect(existsSync(path.join(home, "backups", "notes.txt"))).toBe(true);
  });
});

describe("resolveUiDir", () => {
  it("prefers the packaged dist/ui and falls back to the monorepo path", () => {
    const root = tempDir();
    const packaged = path.join(root, "dist", "ui");
    const mono = path.join(root, "ui", "dist");
    const urls = [new URL(`file://${packaged}`), new URL(`file://${mono}`)];
    expect(resolveUiDir(urls)).toBe(mono);
    mkdirSync(packaged, { recursive: true });
    writeFileSync(path.join(packaged, "index.html"), "<html></html>");
    expect(resolveUiDir(urls)).toBe(packaged);
  });
});

describe("migration failure on boot", () => {
  /** A migrations dir with the real migrations plus a broken one after them. */
  function brokenMigrations(): { dir: string; name: string } {
    const dir = tempDir();
    const real = loadMigrations();
    for (const m of real) writeFileSync(path.join(dir, `${m.name}.sql`), m.sql);
    const name = `${String(real.at(-1)!.version + 1).padStart(4, "0")}_broken`;
    writeFileSync(path.join(dir, `${name}.sql`), "CREATE TABLE upgraded (x); THIS IS NOT SQL;");
    return { dir, name };
  }

  function workspaceNames(home: string): string[] {
    const store = Store.open({ home });
    const names = createServices(store).workspaces.list().map((w) => w.name);
    store.close();
    return names;
  }

  it("restores the upgrade backup and fails with the migration name", async () => {
    const home = tempDir();
    const store = Store.open({ home });
    createServices(store).workspaces.create({ name: "before-upgrade", rootPath: home });
    const backup = backupDatabase(store, home, "0.1.0");
    // A write after the backup that the restore must undo, standing in for a half-applied upgrade.
    createServices(store).workspaces.create({ name: "after-backup", rootPath: tempDir() });
    store.close();
    writeUpgradeMarker(home, { backup, fromVersion: "0.1.0", createdAt: new Date().toISOString() });

    const { dir, name } = brokenMigrations();
    await expect(start({ home, port: await freePort(), migrationsDir: dir })).rejects.toThrow(
      new RegExp(`migration ${name} failed: .*restored the database from .*slate-0\\.1\\.0-`),
    );
    expect(existsSync(lockPath(home))).toBe(false);
    expect(readUpgradeMarker(home)).toBeNull();
    expect(workspaceNames(home)).toEqual(["before-upgrade"]);
  });

  it("without an upgrade marker leaves the rolled-back database alone", async () => {
    const home = tempDir();
    const store = Store.open({ home });
    createServices(store).workspaces.create({ name: "kept", rootPath: home });
    store.close();
    const { dir, name } = brokenMigrations();
    await expect(start({ home, port: await freePort(), migrationsDir: dir })).rejects.toThrow(
      new RegExp(`migration ${name} failed: .*rolled back and the database is unchanged`),
    );
    expect(workspaceNames(home)).toEqual(["kept"]);
  });

  it("a clean boot clears a leftover upgrade marker", async () => {
    const home = tempDir();
    const store = Store.open({ home });
    const backup = backupDatabase(store, home, "0.1.0");
    store.close();
    writeUpgradeMarker(home, { backup, fromVersion: "0.1.0", createdAt: new Date().toISOString() });
    const server = await start({ home, port: await freePort() });
    if (server.status !== "started") throw new Error("expected start");
    await server.close();
    expect(readUpgradeMarker(home)).toBeNull();
  });
});
