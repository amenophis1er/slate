import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

// Deliberately independent of @slate/core so `slate mcp` stays light and never touches the database.

export const DEFAULT_PORT = 4848;

export function home(): string {
  const env = process.env.SLATE_HOME;
  if (!env) return path.join(homedir(), ".slate");
  return path.resolve(env.startsWith("~/") ? path.join(homedir(), env.slice(2)) : env);
}

export function dbFile(dir = home()): string {
  return path.join(dir, "slate.db");
}

export function baseUrl(port: number): string {
  return `http://127.0.0.1:${port}`;
}

export function mcpUrl(port: number): string {
  return `${baseUrl(port)}/mcp`;
}

/** The command that registers slate with the coding agents here; `--port` only when it is not the default. */
export function connectCommand(port: number): string {
  return `slate connect${port === DEFAULT_PORT ? "" : ` --port ${port}`}`;
}

/** The indented mcp/connect lines printed under a "running at" or "listening on" line. */
export function connectLines(port: number): string[] {
  return [`  ${"mcp".padEnd(9)}${mcpUrl(port)}`, `  ${"connect".padEnd(9)}${connectCommand(port)}`];
}

const isPort = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;

export function liveLock(dir = home()): { pid: number; port: number } | null {
  let lock: { pid: number; port: number };
  try {
    lock = JSON.parse(readFileSync(path.join(dir, "server.lock"), "utf8")) as { pid: number; port: number };
  } catch {
    return null;
  }
  // Junk for a port says nothing about where a server is.
  if (!isPort(lock?.port)) return null;
  try {
    process.kill(lock.pid, 0);
    return lock;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM" ? lock : null;
  }
}

/** Port precedence: explicit flag, a live server's lock, SLATE_PORT, `fallback` (the installed service's port), default. */
export function resolvePort(flag?: string, fallback?: number, env: NodeJS.ProcessEnv = process.env): number {
  const lockPort = liveLock()?.port;
  const raw = flag ?? (lockPort !== undefined ? String(lockPort) : undefined) ?? env.SLATE_PORT;
  if (raw === undefined) return fallback ?? DEFAULT_PORT;
  const port = Number(raw);
  if (!isPort(port)) throw new Error(`invalid port: ${raw}`);
  return port;
}

export interface Health {
  ok: boolean;
  version: string;
  pid: number;
  schemaVersion?: number;
  uptime?: number;
  latestVersion?: string | null;
  updateAvailable?: boolean;
}

export async function health(port: number, timeoutMs = 1000): Promise<Health | null> {
  try {
    const res = await fetch(`${baseUrl(port)}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as Health;
    return body.ok ? body : null;
  } catch {
    return null;
  }
}

export async function waitForHealth(port: number, timeoutMs: number, gaveUp: () => boolean = () => false): Promise<Health | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = await health(port);
    if (h) return h;
    if (gaveUp()) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}
