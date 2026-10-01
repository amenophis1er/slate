import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { START_TIMEOUT_MS, launchDaemon, logFile, spawnServer } from "./daemon.js";
import { baseUrl, health, liveLock, waitForHealth } from "./local.js";
import { connectUpstream, createProxyServer } from "./proxy.js";
import { VERSION } from "./version.js";

export async function startForeground(port: number): Promise<number> {
  const { start } = await import("@roadboard/server");
  const result = await start({ port });
  if (result.status === "running") {
    console.log(`roadboard is already running at ${result.url} (pid ${result.pid})`);
    return 0;
  }
  console.log(`roadboard ${VERSION} listening on ${result.url} (pid ${process.pid})`);
  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await result.close();
  return 0;
}

export async function startDaemon(port: number): Promise<number> {
  const lock = liveLock();
  if (lock) {
    console.log(`roadboard is already running at ${baseUrl(lock.port)} (pid ${lock.pid})`);
    return 0;
  }
  const started = await spawnServer(port);
  if (!started) {
    console.error(`roadboard failed to start on port ${port}; see ${logFile()}`);
    return 1;
  }
  console.log(`roadboard ${VERSION} running at ${baseUrl(port)} (pid ${started.pid})`);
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
    throw new Error(`roadboard server did not become healthy on ${baseUrl(port)}; see ${logFile()}`);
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
  await closed;
  await upstream.close();
  return 0;
}
