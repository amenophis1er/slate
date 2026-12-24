import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { startDaemon } from "./commands.js";
import { START_TIMEOUT_MS, logFile } from "./daemon.js";
import { DEFAULT_PORT, type Health, baseUrl, dbFile, mcpUrl, health, home, liveLock, waitForHealth } from "./local.js";
import { stopPid } from "./processes.js";
import { readSchemaVersion } from "./readonly.js";
import type { ServiceManager, ServiceState } from "./service.js";

export interface StopResult {
  wasRunning: boolean;
  viaService: boolean;
  port: number | null;
  pid: number | null;
}

/** Removes the lock file when it still names `pid`, which is gone (a SIGKILLed server cannot clean up after itself). */
function clearLockOf(pid: number, dir: string): void {
  const file = path.join(dir, "server.lock");
  try {
    if ((JSON.parse(readFileSync(file, "utf8")) as { pid?: number }).pid === pid) rmSync(file, { force: true });
  } catch {
    // no lock
  }
}

/**
 * Stops the server: through the init system when a service is installed, then
 * whatever process still holds the lock with SIGTERM, escalating to SIGKILL after 5s.
 */
export async function stopServer(service: ServiceManager | null, options: { home?: string; timeoutMs?: number } = {}): Promise<StopResult> {
  const dir = options.home ?? home();
  const before = liveLock(dir);
  let viaService = false;
  if (service?.installed()) {
    viaService = (await service.state()) === "running";
    await service.stop(); // also when not running, so a crash-looping job stops respawning
  }
  const lock = liveLock(dir);
  if (lock) {
    await stopPid(lock.pid, options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {});
    clearLockOf(lock.pid, dir);
  }
  return { wasRunning: before !== null || viaService, viaService, port: before?.port ?? null, pid: before?.pid ?? null };
}

export async function stopCommand(service: ServiceManager | null): Promise<number> {
  const result = await stopServer(service);
  if (!result.wasRunning) console.log("slate is not running");
  else console.log(`slate stopped${result.viaService ? " (service)" : result.pid ? ` (pid ${result.pid})` : ""}`);
  return 0;
}

export async function restartCommand(service: ServiceManager | null, port: number): Promise<number> {
  if (service?.installed()) {
    await service.restart();
    const servicePort = service.unit()?.port ?? DEFAULT_PORT;
    const up = await waitForHealth(servicePort, START_TIMEOUT_MS);
    if (!up) {
      console.error(`slate: the service did not come back on ${baseUrl(servicePort)}; see ${logFile()}`);
      return 1;
    }
    console.log(`slate ${up.version} restarted at ${baseUrl(servicePort)} (pid ${up.pid}, service)`);
    return 0;
  }
  const stopped = await stopServer(null);
  return startDaemon(stopped.port ?? port, null);
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

export function describeService(service: ServiceManager | null, state: ServiceState | null): string {
  if (!service || !state) return `not supported on ${process.platform}`;
  if (state === "not-installed") return "not installed";
  return `installed, ${state} (${service.platform.kind}, ${service.unitPath})`;
}

export interface StatusInput {
  version: string;
  home: string;
  port: number;
  running: Health | null;
  service: ServiceManager | null;
  serviceState: ServiceState | null;
  /** Update info when no server answers, from the daily check's cache. */
  cachedUpdate: { latestVersion: string | null; updateAvailable: boolean } | null;
  schemaVersion: number | null | Error;
}

function updateLine(update: { latestVersion?: string | null; updateAvailable?: boolean } | null): string {
  if (!update || !update.latestVersion) return "unknown (no registry check yet)";
  return update.updateAvailable ? `${update.latestVersion} available, run \`slate upgrade\`` : `up to date (latest ${update.latestVersion})`;
}

export function statusLines(s: StatusInput): string[] {
  const lines = [`slate ${s.version}`];
  const row = (label: string, value: string) => lines.push(`  ${label.padEnd(9)}${value}`);
  if (s.running) {
    const extra = s.running.version !== s.version ? `, server version ${s.running.version}` : "";
    row("server", `running at ${baseUrl(s.port)}`);
    row("pid", String(s.running.pid));
    row("uptime", `${formatUptime(s.running.uptime ?? 0)}${extra}`);
  } else {
    row("server", "not running");
  }
  row("mcp", mcpUrl(s.port));
  row("db", dbFile(s.home));
  const schema = s.running?.schemaVersion ?? s.schemaVersion;
  row("schema", schema instanceof Error ? `unreadable: ${schema.message}` : schema === null || schema === undefined ? "no database yet" : String(schema));
  row("service", describeService(s.service, s.serviceState));
  row("update", updateLine(s.running ?? s.cachedUpdate));
  return lines;
}

export async function statusCommand(service: ServiceManager | null, port: number, version: string): Promise<number> {
  const dir = home();
  const lock = liveLock(dir);
  const actualPort = lock?.port ?? port;
  const running = await health(actualPort);
  let schemaVersion: number | null | Error = null;
  let cachedUpdate: StatusInput["cachedUpdate"] = null;
  if (!running) {
    try {
      schemaVersion = readSchemaVersion(dir);
    } catch (err) {
      schemaVersion = err as Error;
    }
    const { readUpdateCache, updateCheckOff, updateStatus } = await import("@slate/server");
    const cache = readUpdateCache(dir);
    cachedUpdate = cache && !updateCheckOff(dir) ? updateStatus(version, cache.latestVersion) : null;
  }
  const serviceState = service ? await service.state() : null;
  for (const line of statusLines({ version, home: dir, port: actualPort, running, service, serviceState, cachedUpdate, schemaVersion })) {
    console.log(line);
  }
  return 0;
}
