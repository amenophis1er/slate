import { chmodSync, copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Store } from "@roadboard/core";

export const KEEP_BACKUPS = 5;
const BACKUP_NAME = /^roadboard-(.+)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.db$/;

export function backupsDir(home: string): string {
  return path.join(home, "backups");
}

export function backupFileName(version: string, at: Date): string {
  return `roadboard-${version}-${at.toISOString().replace(/[:.]/g, "-")}.db`;
}

/** Backup files in $ROADBOARD_HOME/backups, oldest first. */
export function listBackups(home: string): string[] {
  let names: string[];
  try {
    names = readdirSync(backupsDir(home));
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, at: BACKUP_NAME.exec(name)?.[2] }))
    .filter((b): b is { name: string; at: string } => b.at !== undefined)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((b) => path.join(backupsDir(home), b.name));
}

/** Deletes all but the newest `keep` backups and returns the removed paths. */
export function pruneBackups(home: string, keep = KEEP_BACKUPS): string[] {
  const all = listBackups(home);
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const file of removed) rmSync(file, { force: true });
  return removed;
}

/** Writes a consistent copy of the store to the backups directory and prunes old ones. */
export function backupDatabase(store: Store, home: string, version: string, at = new Date()): string {
  const target = path.join(backupsDir(home), backupFileName(version, at));
  store.backup(target);
  pruneBackups(home);
  return target;
}

/**
 * Written by `roadboard upgrade` right before it installs a new version. A server
 * whose migration fails restores this backup; a server that boots cleanly removes it.
 */
export interface UpgradeMarker {
  backup: string;
  fromVersion: string;
  createdAt: string;
}

export function upgradeMarkerPath(home: string): string {
  return path.join(home, "upgrade-pending.json");
}

export function writeUpgradeMarker(home: string, marker: UpgradeMarker): void {
  writeFileSync(upgradeMarkerPath(home), JSON.stringify(marker), { mode: 0o600 });
}

export function readUpgradeMarker(home: string): UpgradeMarker | null {
  try {
    const parsed = JSON.parse(readFileSync(upgradeMarkerPath(home), "utf8")) as Partial<UpgradeMarker>;
    return typeof parsed.backup === "string" ? (parsed as UpgradeMarker) : null;
  } catch {
    return null;
  }
}

export function clearUpgradeMarker(home: string): void {
  rmSync(upgradeMarkerPath(home), { force: true });
}

/** Replaces roadboard.db with `backup`. The database must not be open. */
export function restoreBackup(home: string, backup: string): void {
  const db = path.join(home, "roadboard.db");
  for (const suffix of ["-wal", "-shm"]) rmSync(db + suffix, { force: true });
  copyFileSync(backup, db);
  chmodSync(db, 0o600);
}

const MIGRATION_FAILED = /^migration (\S+) failed/;

/**
 * Turns a failed boot into the error the server exits with. A failed migration is
 * rolled back by the store; when an upgrade left a marker, its backup is restored
 * as well so the database is exactly what the previous version had.
 */
export function migrationFailure(home: string, err: unknown): unknown {
  const message = err instanceof Error ? err.message : String(err);
  const match = MIGRATION_FAILED.exec(message);
  if (!match) return err;
  const marker = readUpgradeMarker(home);
  if (marker && existsSync(marker.backup)) {
    restoreBackup(home, marker.backup);
    clearUpgradeMarker(home);
    return new Error(`${message}; restored the database from ${marker.backup}`, { cause: err });
  }
  return new Error(`${message}; the migration was rolled back and the database is unchanged`, { cause: err });
}
