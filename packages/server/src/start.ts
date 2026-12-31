import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
import { createAdaptorServer } from "@hono/node-server";
import { Store, createServices, slateHome } from "@slate/core";
import { closeBrowsers } from "@slate/mcp";
import { type ArchRunner, createArchAuto } from "./arch-auto.js";
import { createApp } from "./app.js";
import { clearUpgradeMarker, migrationFailure } from "./backups.js";
import { acquireLock, releaseLock } from "./lock.js";
import { type LatestVersionFetcher, createUpdateChecker, registryFetcher, updateCheckOff } from "./update-check.js";
import type { Updater } from "./update-run.js";
import { VERSION } from "./version.js";

export const DEFAULT_PORT = 4848;
export const HOST = "127.0.0.1";

export interface StartOptions {
  port?: number;
  home?: string;
  version?: string;
  /** Overrides core's migrations directory (tests). */
  migrationsDir?: string;
  /** Latest-version lookup for the daily update check; null disables it. Defaults to the npm registry unless the user turned the check off. */
  fetchLatest?: LatestVersionFetcher | null;
  /**
   * Runs the architecture generator for projects that keep their views current (arch_auto); the CLI passes one that spawns
   * `slate arch generate`. Without one (tests, an embedded server) those projects are left alone.
   */
  archRunner?: ArchRunner | null;
  /** Installs a newer version when the user's page asks for it; the CLI passes one. Without one the page says how to. */
  updater?: Updater | null;
  /** How often those projects' HEADs are read; default ARCH_POLL_MS. */
  archPollMs?: number;
}

export interface RunningServer {
  status: "started";
  url: string;
  port: number;
  close(): Promise<void>;
}

export interface AlreadyRunning {
  status: "running";
  url: string;
  port: number;
  pid: number;
}

export function serverUrl(port: number): string {
  return `http://${HOST}:${port}`;
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      if (err.code === "EADDRINUSE") {
        reject(new Error(`port ${port} is already in use by another process; pass --port <n> to use a different port`));
      } else {
        reject(err);
      }
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, HOST);
  });
}

/** How often projects with gitTransitions on are synced from git. */
export const GIT_SYNC_MS = 60_000;
/** How long after a change a project's roadmap file is written. */
export const ROADMAP_DEBOUNCE_MS = 1_000;

export async function start(options: StartOptions = {}): Promise<RunningServer | AlreadyRunning> {
  const home = options.home ?? slateHome();
  const port = options.port ?? DEFAULT_PORT;
  const version = options.version ?? VERSION;
  mkdirSync(home, { recursive: true, mode: 0o700 });

  const lock = acquireLock(home, port);
  if (!lock.acquired) return { status: "running", url: serverUrl(lock.holder.port), port: lock.holder.port, pid: lock.holder.pid };

  let store: Store | null = null;
  try {
    try {
      store = Store.open({ home, appVersion: version, ...(options.migrationsDir ? { migrationsDir: options.migrationsDir } : {}) });
    } catch (err) {
      throw migrationFailure(home, err);
    }
    clearUpgradeMarker(home);
    const services = createServices(store);
    const fetchLatest = options.fetchLatest !== undefined ? options.fetchLatest : registryFetcher;
    const updates = createUpdateChecker({ home, version, fetchLatest, ...(options.fetchLatest === undefined ? { off: () => updateCheckOff(home) } : {}) });
    const app = createApp({ services, port, version, updates, updater: options.updater ?? null, slateHome: home });
    const server = createAdaptorServer({ fetch: app.fetch }) as Server;
    await listen(server, port);
    updates.status(); // first check in the background; never delays startup
    // Projects with gitTransitions on move their items from git activity, checked every minute.
    let syncing = false;
    const sync = async () => {
      if (syncing) return;
      syncing = true;
      try {
        for (const w of services.overview().workspaces) {
          for (const p of w.projects) if (p.gitTransitions && !p.archived) await services.items.syncFromGit(p.id).catch(() => []);
        }
      } finally {
        syncing = false;
      }
    };
    const gitTimer = setInterval(() => void sync(), GIT_SYNC_MS);
    gitTimer.unref();
    void sync();
    // Opt-in roadmap files follow the board a moment after each change (several changes, one write).
    const pendingRoadmaps = new Map<string, NodeJS.Timeout>();
    const writeRoadmap = (projectId: string) => {
      clearTimeout(pendingRoadmaps.get(projectId));
      const timer = setTimeout(() => {
        pendingRoadmaps.delete(projectId);
        try {
          services.roadmapFile.sync(projectId);
        } catch {}
      }, ROADMAP_DEBOUNCE_MS);
      timer.unref();
      pendingRoadmaps.set(projectId, timer);
    };
    const unsubscribe = services.events.subscribe((event) => {
      // An issue is not on the board, and the file leaves messages, reviews and wake-ups out: it does not change with them.
      if (event.type.startsWith("issue.") || event.type === "item.messages" || event.type === "project.messages" || event.type === "item.reviews" || event.type === "item.wakes") return;
      if (event.projectId && services.roadmapFile.enabled().includes(event.projectId)) writeRoadmap(event.projectId);
    });
    for (const id of services.roadmapFile.enabled()) writeRoadmap(id);
    // Opt-in architecture views follow HEAD, generated in a child process one project at a time.
    const archAuto = options.archRunner ? createArchAuto({ services, run: options.archRunner, ...(options.archPollMs ? { pollMs: options.archPollMs } : {}) }) : null;
    const opened = store;
    let closing: Promise<void> | null = null;
    return {
      status: "started",
      url: serverUrl(port),
      port,
      close: () =>
        (closing ??= new Promise<void>((resolve) => {
          clearInterval(gitTimer);
          unsubscribe();
          archAuto?.close();
          closeBrowsers();
          services.architecture.close();
          services.prs.close();
          for (const timer of pendingRoadmaps.values()) clearTimeout(timer);
          server.close(() => resolve());
          server.closeAllConnections();
        }).finally(() => {
          opened.close();
          releaseLock(home);
        })),
    };
  } catch (err) {
    store?.close();
    releaseLock(home);
    throw err;
  }
}
