import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export interface LockInfo {
  pid: number;
  port: number;
  startedAt: string;
}

export function lockPath(home: string): string {
  return path.join(home, "server.lock");
}

export function readLock(home: string): LockInfo | null {
  try {
    const parsed = JSON.parse(readFileSync(lockPath(home), "utf8")) as Partial<LockInfo>;
    if (typeof parsed.pid !== "number" || typeof parsed.port !== "number") return null;
    return parsed as LockInfo;
  } catch {
    return null;
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes the lock, replacing a stale one. Returns the live holder instead when another server owns it. */
export function acquireLock(home: string, port: number): { acquired: true } | { acquired: false; holder: LockInfo } {
  const info: LockInfo = { pid: process.pid, port, startedAt: new Date().toISOString() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lockPath(home), JSON.stringify(info), { flag: "wx", mode: 0o600 });
      return { acquired: true };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const holder = readLock(home);
    if (holder && holder.pid !== process.pid && isAlive(holder.pid)) return { acquired: false, holder };
    rmSync(lockPath(home), { force: true });
  }
  throw new Error(`could not take ${lockPath(home)}`);
}

export function releaseLock(home: string): void {
  if (readLock(home)?.pid === process.pid) rmSync(lockPath(home), { force: true });
}
