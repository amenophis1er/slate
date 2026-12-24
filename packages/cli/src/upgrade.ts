import { existsSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { Store, isInside } from "@slate/core";
import { backupDatabase, clearUpgradeMarker, compareVersions, writeUpdateCache, writeUpgradeMarker } from "@slate/server";
import { BIN, START_TIMEOUT_MS, logFile, spawnServer } from "./daemon.js";
import { DEFAULT_PORT, type Health, baseUrl, dbFile, health, home, waitForHealth } from "./local.js";
import { stopServer } from "./lifecycle.js";
import { type Runner, run } from "./run.js";
import { type ServiceManager, currentSpec } from "./service.js";

// Everything the upgrade needs after the new version is installed is imported statically
// above: the package files on disk are replaced mid-run, so a late dynamic import could miss.

export interface InstallMethod {
  manager: "npm" | "pnpm";
  /** The package manager's global node_modules. */
  root: string;
}

export const MANUAL_STEPS = [
  "slate was not installed with `npm i -g` or `pnpm add -g`, so it cannot upgrade itself. To upgrade by hand:",
  "  slate stop",
  "  npm i -g slateboard@latest      (or reinstall the way you installed it)",
  "  slate start --daemon        (or `slate service install` to refresh the service unit)",
];

export function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Where a global root keeps slateboard's bin.js: `<root>/slateboard` for npm and pnpm before 11,
 * `<root>/<hash>/node_modules/slateboard` for pnpm 11, whose files live in its store outside the root. pnpm 11 links to the
 * folder that is installed, which comes first: an install that failed can leave another behind for a while.
 */
export function globalEntries(root: string): string[] {
  const entries = [path.join(root, "slateboard", "dist", "bin.js")];
  try {
    const all = readdirSync(root, { withFileTypes: true });
    const linked = new Set(all.filter((e) => e.isSymbolicLink()).map((e) => real(path.join(root, e.name))));
    const dirs = all.filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => path.join(root, e.name));
    const last = (dir: string) => (linked.has(real(dir)) ? 0 : 1);
    for (const dir of dirs.sort((a, b) => last(a) - last(b))) entries.push(path.join(dir, "node_modules", "slateboard", "dist", "bin.js"));
  } catch {}
  return entries.filter((entry) => existsSync(entry));
}

/** npm or pnpm, whichever global root holds the running bin.js, directly or through one of its entries. */
export async function detectInstall(bin: string, runner: Runner = run): Promise<InstallMethod | null> {
  const running = real(bin);
  for (const manager of ["npm", "pnpm"] as const) {
    const result = await runner(manager, ["root", "-g"]);
    const root = result.stdout.trim().split("\n").at(-1)?.trim();
    if (result.code !== 0 || !root) continue;
    if (isInside(running, real(root)) || globalEntries(root).some((entry) => real(entry) === running)) return { manager, root };
  }
  return null;
}

/** The registry's latest version via `npm view`, or null when the package is not published (E404). */
export async function npmLatest(runner: Runner = run): Promise<string | null> {
  const result = await runner("npm", ["view", "slateboard", "version", "--json"]);
  if (result.code !== 0) {
    if (/E404|404 Not Found/.test(result.stdout + result.stderr)) return null;
    throw new Error((result.stderr || result.stdout).trim().split("\n")[0] || `npm view exited ${result.code}`);
  }
  const parsed = JSON.parse(result.stdout) as unknown;
  const version = Array.isArray(parsed) ? parsed.at(-1) : parsed;
  if (typeof version !== "string") throw new Error(`unexpected npm view output: ${result.stdout.trim()}`);
  return version;
}

export interface Previous {
  running: boolean;
  service: boolean;
  port: number;
}

export interface UpgradeDeps {
  version: string;
  latest(): Promise<string | null>;
  detect(): Promise<InstallMethod | null>;
  stop(): Promise<Previous>;
  /** Backs up the database; null when there is none yet. */
  backup(): string | null;
  markPending(backup: string): void;
  clearPending(): void;
  /** Installs `version` and returns the new bin.js. */
  install(method: InstallMethod, version: string): Promise<string>;
  installedVersion(bin: string): Promise<string>;
  /** Brings back what ran before, from `bin` (null: the current one). Null when nothing answers /health. */
  start(previous: Previous, bin: string | null): Promise<Health | null>;
  out(line: string): void;
  err(line: string): void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function upgrade(deps: UpgradeDeps, options: { check: boolean }): Promise<number> {
  let latest: string | null;
  try {
    latest = await deps.latest();
  } catch (err) {
    deps.err(`slate: could not check the registry: ${message(err)}`);
    return 1;
  }
  if (latest === null) {
    deps.out(`slate ${deps.version}: not published on the npm registry yet, nothing to upgrade to`);
    return 0;
  }
  if (compareVersions(latest, deps.version) <= 0) {
    deps.out(`slate ${deps.version} is up to date`);
    return 0;
  }
  if (options.check) {
    deps.out(`update available: ${deps.version} -> ${latest}; run \`slate upgrade\``);
    return 0;
  }

  const method = await deps.detect();
  if (!method) {
    for (const line of MANUAL_STEPS) deps.err(line);
    return 1;
  }

  const previous = await deps.stop();
  let backup: string | null;
  try {
    backup = deps.backup();
  } catch (err) {
    deps.err(`slate: backup failed, nothing was changed: ${message(err)}`);
    await deps.start(previous, null);
    return 1;
  }
  if (backup) {
    deps.markPending(backup);
    deps.out(`backed up the database to ${backup}`);
  }

  let bin: string;
  try {
    bin = await deps.install(method, latest);
  } catch (err) {
    deps.clearPending();
    deps.err(`slate: ${method.manager} install failed, still on ${deps.version}: ${message(err)}`);
    await deps.start(previous, null);
    return 1;
  }
  const installed = await deps.installedVersion(bin).catch(() => latest);

  if (!previous.running && !previous.service) {
    deps.out(`upgraded slate ${deps.version} -> ${installed}; the database migrates when the server next starts`);
    return 0;
  }
  const up = await deps.start(previous, bin);
  if (!up) {
    deps.err(
      `slate: upgraded to ${installed} but the server did not come up; see ${logFile()}` +
        (backup ? `. A failed migration restores ${backup} on boot.` : ""),
    );
    return 1;
  }
  deps.out(`upgraded slate ${deps.version} -> ${up.version}`);
  deps.out(`health: ok, schema ${up.schemaVersion ?? "?"}, pid ${up.pid}, ${baseUrl(previous.port)}`);
  return 0;
}

/** The real dependencies: npm/pnpm, the lock or service, Store.backup, the upgrade marker. */
export function realUpgradeDeps(service: ServiceManager | null, version: string, fallbackPort: number): UpgradeDeps {
  const dir = home();
  return {
    version,
    latest: async () => {
      const latest = await npmLatest();
      try {
        writeUpdateCache(dir, { checkedAt: new Date().toISOString(), latestVersion: latest });
      } catch {
        // the cache is a convenience
      }
      return latest;
    },
    detect: () => detectInstall(BIN),
    stop: async () => {
      const isService = service?.installed() === true;
      const stopped = await stopServer(service);
      const port = isService ? (service!.unit()?.port ?? DEFAULT_PORT) : (stopped.port ?? fallbackPort);
      return { running: stopped.wasRunning, service: isService, port };
    },
    backup: () => {
      if (!existsSync(dbFile(dir))) return null;
      const store = Store.open({ home: dir, appVersion: version });
      try {
        return backupDatabase(store, dir, version);
      } finally {
        store.close();
      }
    },
    markPending: (backup) => writeUpgradeMarker(dir, { backup, fromVersion: version, createdAt: new Date().toISOString() }),
    clearPending: () => clearUpgradeMarker(dir),
    install: async (method, target) => {
      const args = method.manager === "npm" ? ["install", "-g", `slateboard@${target}`] : ["add", "-g", `slateboard@${target}`];
      const result = await run(method.manager, args, { inherit: true });
      if (result.code !== 0) throw new Error(`${method.manager} ${args.join(" ")} exited ${result.code}`);
      // The global root's slateboard entry is stable across versions (pnpm's realpath is not).
      return globalEntries(method.root)[0] ?? path.join(method.root, "slateboard", "dist", "bin.js");
    },
    installedVersion: async (bin) => (await run(process.execPath, [bin, "--version"])).stdout.trim(),
    start: async (previous, bin) => {
      if (previous.service && service) {
        if (bin) await service.install(currentSpec({ bin, ...(previous.port !== DEFAULT_PORT ? { port: previous.port } : {}) }));
        else await service.start();
        return waitForHealth(previous.port, START_TIMEOUT_MS);
      }
      if (!previous.running) return null;
      const started = await spawnServer(previous.port, bin ?? BIN);
      return started ? health(previous.port) : null;
    },
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
}
