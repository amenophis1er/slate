import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { home, waitForHealth } from "./local.js";

/** This build's bin.js: dist/bin.js in the package, also when bundled (chunks sit next to it). */
export const BIN = fileURLToPath(new URL("./bin.js", import.meta.url));
const START_TIMEOUT_MS = 15_000;

export function logFile(dir = home()): string {
  return path.join(dir, "logs", "server.log");
}

/** Spawns `<bin> start --port <port>` detached with output to the log file and waits for /health. */
export async function spawnServer(port: number, bin = BIN): Promise<{ pid: number } | null> {
  mkdirSync(path.dirname(logFile()), { recursive: true, mode: 0o700 });
  const out = openSync(logFile(), "a", 0o600);
  const child = spawn(process.execPath, [bin, "start", "--port", String(port)], { detached: true, stdio: ["ignore", out, out] });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  child.unref();
  const ok = await waitForHealth(port, START_TIMEOUT_MS, () => exited);
  return ok ? { pid: ok.pid } : null;
}

/** Runs `slate start --daemon --port <port>` and resolves when that launcher exits (the server it starts stays up). */
export function launchDaemon(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, "start", "--daemon", "--port", String(port)], { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", () => resolve());
  });
}

export { START_TIMEOUT_MS };
