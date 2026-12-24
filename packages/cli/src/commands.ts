import { spawn } from "node:child_process";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BIN, START_TIMEOUT_MS, launchDaemon, logFile, spawnServer } from "./daemon.js";
import { DEFAULT_PORT, baseUrl, connectLines, health, liveLock, waitForHealth } from "./local.js";
import { connectUpstream, createProxyServer, watchTools } from "./proxy.js";
import type { ServiceManager } from "./service.js";
import { VERSION } from "./version.js";

/** Opens `url` in the default browser; best effort, never fails the command. */
export function openBrowser(url: string, os: NodeJS.Platform = process.platform): void {
  const [cmd, args] = os === "darwin" ? ["open", [url]] : os === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // no browser available
  }
}

/**
 * Runs the server in this process until SIGINT/SIGTERM. `service` is the mode the
 * init system uses: an already-running server is an error rather than a no-op.
 */
export async function startForeground(port: number, options: { open?: boolean; service?: boolean } = {}): Promise<number> {
  const { start, cliArchRunner } = await import("@slate/server");
  const { pageUpdater } = await import("./update.js");
  // Projects that keep their architecture views current run this build's `slate arch generate` in a child process.
  const result = await start({ port, version: VERSION, archRunner: cliArchRunner([process.execPath, ...process.execArgv, BIN, "arch"]), updater: pageUpdater() });
  if (result.status === "running") {
    if (options.service) {
      console.error(`slate: another server already runs at ${result.url} (pid ${result.pid}); stop it with \`slate stop\``);
      return 1;
    }
    console.log(`slate is already running at ${result.url} (pid ${result.pid})`);
    if (options.open) openBrowser(result.url);
    return 0;
  }
  console.log(`slate ${VERSION} listening on ${result.url} (pid ${process.pid})`);
  for (const line of connectLines(result.port)) console.log(line);
  if (options.open) openBrowser(result.url);
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await result.close();
  return 0;
}

/** Starts the installed service when there is one, else a detached server. */
export async function startDaemon(port: number, service: ServiceManager | null): Promise<number> {
  if (service?.installed()) {
    const servicePort = service.unit()?.port ?? DEFAULT_PORT;
    await service.start();
    const up = await waitForHealth(servicePort, START_TIMEOUT_MS);
    if (!up) {
      console.error(`slate: the service did not become healthy on ${baseUrl(servicePort)}; see ${logFile()}`);
      return 1;
    }
    console.log(`slate ${up.version} running at ${baseUrl(servicePort)} (pid ${up.pid}, service)`);
    for (const line of connectLines(servicePort)) console.log(line);
    return 0;
  }
  const lock = liveLock();
  if (lock) {
    console.log(`slate is already running at ${baseUrl(lock.port)} (pid ${lock.pid})`);
    return 0;
  }
  const started = await spawnServer(port);
  if (!started) {
    console.error(`slate: failed to start on port ${port}; see ${logFile()}`);
    return 1;
  }
  console.log(`slate ${VERSION} running at ${baseUrl(port)} (pid ${started.pid})`);
  for (const line of connectLines(port)) console.log(line);
  return 0;
}

/** Makes sure a server answers /health on `port`, launching a daemon if none does. */
export async function ensureServer(
  port: number,
  launch: (port: number) => Promise<void> = launchDaemon,
  timeoutMs = START_TIMEOUT_MS,
): Promise<void> {
  if (await health(port)) return;
  await launch(port);
  if (!(await waitForHealth(port, timeoutMs))) {
    throw new Error(`slate server did not become healthy on ${baseUrl(port)}; see ${logFile()}`);
  }
}

export async function mcpStdio(port: number): Promise<number> {
  await ensureServer(port);
  const upstream = await connectUpstream(port, VERSION);
  const server = createProxyServer(upstream, { cwd: process.cwd(), version: VERSION });
  const closed = new Promise<void>((resolve) => {
    server.onclose = () => resolve();
  });
  await server.connect(new StdioServerTransport());
  const stop = watchTools(server, upstream);
  await closed;
  stop();
  await upstream.close();
  return 0;
}
