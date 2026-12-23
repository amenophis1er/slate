import { accessSync, constants, existsSync, readFileSync, realpathSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { type Health, baseUrl, dbFile } from "./local.js";
import { isAlive } from "./processes.js";
import { type ProjectPath, activeProjectPaths, openReadOnly, schemaVersionOf } from "./readonly.js";
import { hookInstalled } from "./hooks.js";
import type { ServiceManager } from "./service.js";

export type Level = "ok" | "warn" | "fail";

export interface Check {
  level: Level;
  name: string;
  detail: string;
}

export interface DoctorContext {
  home: string;
  /** The port to expect a server on when no lock names one. */
  port: number;
  service: ServiceManager | null;
  /** The bin.js this CLI runs from, which an installed unit should match. */
  bin: string;
  expectedSchema: number;
  health(port: number): Promise<Health | null>;
  /** Active projects from the running server's API. */
  projects(port: number): Promise<ProjectPath[]>;
  /** The state of each opt-in roadmap file, from the running server's API. */
  roadmaps?(port: number): Promise<{ name: string; state: string; file: string }[]>;
  portFree?(port: number): Promise<boolean>;
}

export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

function readRawLock(home: string): { pid: number; port: number } | "missing" | "invalid" {
  let text: string;
  try {
    text = readFileSync(path.join(home, "server.lock"), "utf8");
  } catch {
    return "missing";
  }
  try {
    const lock = JSON.parse(text) as { pid?: unknown; port?: unknown };
    return typeof lock.pid === "number" && typeof lock.port === "number" ? { pid: lock.pid, port: lock.port } : "invalid";
  } catch {
    return "invalid";
  }
}

function schemaCheck(actual: number, expected: number): Check {
  if (actual === expected) return { level: "ok", name: "schema", detail: `version ${actual}, current` };
  if (actual < expected) return { level: "warn", name: "schema", detail: `version ${actual}, this slate expects ${expected}; migrates on next start` };
  return { level: "fail", name: "schema", detail: `version ${actual} is newer than this slate understands (${expected}); run \`slate upgrade\`` };
}

/** Read-only checks; the database is opened directly (read-only) only when no server answers. */
export async function doctor(ctx: DoctorContext): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (level: Level, name: string, detail: string) => checks.push({ level, name, detail });

  // lock and server
  const lock = readRawLock(ctx.home);
  let running: Health | null = null;
  let port = ctx.port;
  if (lock === "missing") add("ok", "lock", "no lock file (server not running)");
  else if (lock === "invalid") add("warn", "lock", "unreadable lock file; the next start replaces it");
  else if (!isAlive(lock.pid)) add("warn", "lock", `stale lock: pid ${lock.pid} is not running; the next start replaces it`);
  else {
    port = lock.port;
    running = await ctx.health(lock.port);
    if (running && running.pid === lock.pid) add("ok", "lock", `held by pid ${lock.pid} on port ${lock.port}`);
    else add("fail", "lock", `pid ${lock.pid} holds the lock but ${baseUrl(lock.port)}/health does not answer for it`);
  }

  // port
  if (running) add("ok", "port", `server answers on ${baseUrl(port)}`);
  else if (lock !== "missing" && lock !== "invalid" && isAlive(lock.pid)) add("fail", "port", `nothing healthy on ${baseUrl(port)}`);
  else if (await (ctx.portFree ?? portFree)(port)) add("ok", "port", `port ${port} is free`);
  else add("fail", "port", `port ${port} is in use by another process; pass --port <n> or free it`);

  // database, schema and project paths
  const file = dbFile(ctx.home);
  let projects: ProjectPath[] | null = null;
  if (running) {
    try {
      accessSync(file, constants.R_OK);
      add("ok", "db", `${file} readable`);
    } catch (err) {
      add("fail", "db", `${file}: ${(err as Error).message}`);
    }
    if (running.schemaVersion !== undefined) checks.push(schemaCheck(running.schemaVersion, ctx.expectedSchema));
    try {
      projects = await ctx.projects(port);
    } catch (err) {
      add("fail", "projects", `could not list projects: ${(err as Error).message}`);
    }
  } else if (!existsSync(file)) {
    add("warn", "db", `no database at ${file} yet; the first start creates it`);
  } else {
    try {
      const db = openReadOnly(file);
      try {
        const version = schemaVersionOf(db);
        add("ok", "db", `${file} readable`);
        checks.push(schemaCheck(version, ctx.expectedSchema));
        if (version > 0) projects = activeProjectPaths(db);
      } finally {
        db.close();
      }
    } catch (err) {
      add("fail", "db", `cannot read ${file}: ${(err as Error).message}`);
    }
  }
  if (projects) {
    const missing = projects.filter((p) => !existsSync(p.path));
    for (const p of missing) {
      const fix =
        p.workspace && !existsSync(p.workspace.rootPath)
          ? `its workspace's folder ${p.workspace.rootPath} is gone too; if it moved, run \`slate ws path ${JSON.stringify(p.workspace.name)}\` in its new folder`
          : `if it moved, run \`slate project path ${p.key ?? JSON.stringify(p.name)}\` in its new folder`;
      add("warn", "project", `${p.name}: ${p.path} does not exist; ${fix}`);
    }
    if (missing.length === 0) add("ok", "projects", `${projects.length} project path${projects.length === 1 ? "" : "s"} exist`);
    const present = projects.filter((p) => existsSync(p.path));
    const hooked = (await Promise.all(present.map((p) => hookInstalled(p.path).catch(() => null)))).filter((h) => h !== null);
    if (hooked.length > 0) {
      const on = hooked.filter(Boolean).length;
      add("ok", "hooks", `commit-msg hook in ${on} of ${hooked.length} project repositor${hooked.length === 1 ? "y" : "ies"}${on < hooked.length ? " (slate hooks install in a project adds it)" : ""}`);
    }
  }

  // opt-in roadmap files: a hand edit is never overwritten, so say so
  if (running && ctx.roadmaps) {
    try {
      for (const r of await ctx.roadmaps(port)) {
        if (r.state === "edited") add("warn", "roadmap", `${r.name}: ${r.file} is not as slate wrote it (edited by hand, or there before), so slate leaves it alone; slate import it, or delete it and slate writes it afresh at the next change`);
      }
    } catch {}
  }

  // service unit
  const service = ctx.service;
  if (!service) add("ok", "service", `user services are not supported on ${process.platform}`);
  else if (!service.installed()) add("ok", "service", "not installed");
  else {
    const unit = service.unit();
    if (!unit) add("fail", "service", `cannot read ${service.unitPath}`);
    else if (!existsSync(unit.bin)) add("fail", "service", `${service.unitPath} runs ${unit.bin}, which does not exist; run \`slate service install\``);
    else if (real(unit.bin) !== real(ctx.bin)) add("warn", "service", `${service.unitPath} runs ${unit.bin}, not this binary (${ctx.bin}); run \`slate service install\``);
    else add("ok", "service", `${service.platform.kind} unit ${service.unitPath} runs this binary`);
  }

  return checks;
}

export function formatCheck(c: Check): string {
  return `${c.level.padEnd(5)} ${c.name.padEnd(9)} ${c.detail}`;
}
