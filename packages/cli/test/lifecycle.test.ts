import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { start } from "@roadboard/server";
import { describe, expect, it } from "vitest";
import { formatUptime, statusLines, stopServer } from "../src/lifecycle.js";
import { isAlive, stopPid } from "../src/processes.js";
import { ServiceManager } from "../src/service.js";
import type { Platform } from "../src/unit.js";
import { cleanups, freePort, tempDir } from "./helpers.js";

/** A node child that prints "ready" once its signal handlers are set up. */
async function child(code: string): Promise<ChildProcess & { pid: number }> {
  const proc = spawn(process.execPath, ["-e", `${code}; setInterval(() => {}, 1000); console.log("ready")`], { stdio: ["ignore", "pipe", "ignore"] });
  cleanups.push(() => proc.kill("SIGKILL"));
  await new Promise<void>((resolve) => proc.stdout!.once("data", () => resolve()));
  return proc as ChildProcess & { pid: number };
}

describe("stopPid", () => {
  it("terminates with SIGTERM", async () => {
    const proc = await child("");
    expect(await stopPid(proc.pid)).toBe("terminated");
    expect(isAlive(proc.pid)).toBe(false);
  });

  it("escalates to SIGKILL when SIGTERM is ignored past the timeout", async () => {
    const proc = await child("process.on('SIGTERM', () => {})");
    const started = Date.now();
    expect(await stopPid(proc.pid, { timeoutMs: 300 })).toBe("killed");
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    expect(isAlive(proc.pid)).toBe(false);
  });

  it("reports a pid that is not running as gone", async () => {
    expect(await stopPid(2 ** 22 + 4321)).toBe("gone");
  });
});

describe("stopServer", () => {
  it("stops the lock holder and removes a lock it could not clean up", async () => {
    const home = tempDir();
    const proc = await child("process.on('SIGTERM', () => {})");
    writeFileSync(path.join(home, "server.lock"), JSON.stringify({ pid: proc.pid, port: 4999, startedAt: "x" }));
    const result = await stopServer(null, { home, timeoutMs: 200 });
    expect(result).toEqual({ wasRunning: true, viaService: false, port: 4999, pid: proc.pid });
    expect(existsSync(path.join(home, "server.lock"))).toBe(false);
  });

  it("reports not running for no lock or a stale one", async () => {
    const home = tempDir();
    expect(await stopServer(null, { home })).toMatchObject({ wasRunning: false });
    writeFileSync(path.join(home, "server.lock"), JSON.stringify({ pid: 2 ** 22 + 99, port: 1 }));
    expect(await stopServer(null, { home })).toMatchObject({ wasRunning: false });
  });

  it("delegates to an installed service before falling back to the pid", async () => {
    const home = tempDir();
    const port = await freePort();
    const server = await start({ home, port, version: "test" });
    if (server.status !== "started") throw new Error("expected start");
    const calls: string[] = [];
    const unitPath = path.join(tempDir(), "unit");
    writeFileSync(unitPath, "unit");
    const platform: Platform = {
      kind: "launchd",
      unitPath,
      render: () => "",
      parse: () => ({ bin: "/bin.js" }),
      load: async () => void calls.push("load"),
      unload: async () => void calls.push("unload"),
      removed: async () => {},
      start: async () => void calls.push("start"),
      stop: async () => {
        calls.push("stop");
        await server.close(); // what the init system's SIGTERM does to the real server
      },
      restart: async () => void calls.push("restart"),
      running: async () => true,
    };
    const result = await stopServer(new ServiceManager(platform), { home });
    expect(calls).toEqual(["stop"]);
    expect(result).toEqual({ wasRunning: true, viaService: true, port, pid: process.pid });
    expect(existsSync(path.join(home, "server.lock"))).toBe(false);
  });
});

describe("status", () => {
  it("formats uptime", () => {
    expect(formatUptime(5)).toBe("5s");
    expect(formatUptime(125)).toBe("2m 5s");
    expect(formatUptime(3 * 3600 + 120)).toBe("3h 2m");
    expect(formatUptime(2 * 86400 + 3600)).toBe("2d 1h");
  });

  it("prints version, pid, port, uptime, db, schema, service and update for a running server", () => {
    const lines = statusLines({
      version: "0.1.0",
      home: "/h",
      port: 4848,
      running: { ok: true, version: "0.1.0", pid: 77, uptime: 61, schemaVersion: 1, latestVersion: "0.2.0", updateAvailable: true },
      service: null,
      serviceState: null,
      cachedUpdate: null,
      schemaVersion: null,
    });
    expect(lines).toEqual([
      "roadboard 0.1.0",
      "  server   running at http://127.0.0.1:4848",
      "  pid      77",
      "  uptime   1m 1s",
      "  mcp      http://127.0.0.1:4848/mcp",
      "  db       /h/roadboard.db",
      "  schema   1",
      `  service  not supported on ${process.platform}`,
      "  update   0.2.0 available, run `roadboard upgrade`",
    ]);
  });

  it("reads schema and update info offline", () => {
    const lines = statusLines({
      version: "0.2.0",
      home: "/h",
      port: 4848,
      running: null,
      service: null,
      serviceState: null,
      cachedUpdate: { latestVersion: "0.2.0", updateAvailable: false },
      schemaVersion: 1,
    });
    expect(lines).toContain("  server   not running");
    expect(lines).toContain("  mcp      http://127.0.0.1:4848/mcp");
    expect(lines).toContain("  schema   1");
    expect(lines).toContain("  update   up to date (latest 0.2.0)");
    expect(statusLines({ version: "1", home: "/h", port: 1, running: null, service: null, serviceState: null, cachedUpdate: null, schemaVersion: null })).toContain(
      "  schema   no database yet",
    );
  });
});
