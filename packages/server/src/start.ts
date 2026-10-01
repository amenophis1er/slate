import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
import { createAdaptorServer } from "@hono/node-server";
import { Store, createServices, roadboardHome } from "@roadboard/core";
import { createApp } from "./app.js";
import { acquireLock, releaseLock } from "./lock.js";
import { VERSION } from "./version.js";

export const DEFAULT_PORT = 4848;
export const HOST = "127.0.0.1";

export interface StartOptions {
  port?: number;
  home?: string;
  version?: string;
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

export async function start(options: StartOptions = {}): Promise<RunningServer | AlreadyRunning> {
  const home = options.home ?? roadboardHome();
  const port = options.port ?? DEFAULT_PORT;
  const version = options.version ?? VERSION;
  mkdirSync(home, { recursive: true, mode: 0o700 });

  const lock = acquireLock(home, port);
  if (!lock.acquired) return { status: "running", url: serverUrl(lock.holder.port), port: lock.holder.port, pid: lock.holder.pid };

  let store: Store | null = null;
  try {
    store = Store.open({ home, appVersion: version });
    const services = createServices(store);
    const app = createApp({ services, port, version });
    const server = createAdaptorServer({ fetch: app.fetch }) as Server;
    await listen(server, port);
    const opened = store;
    let closing: Promise<void> | null = null;
    return {
      status: "started",
      url: serverUrl(port),
      port,
      close: () =>
        (closing ??= new Promise<void>((resolve) => {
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
