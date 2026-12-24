import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isAlive } from "./lock.js";

/**
 * An update of slate, from a page or from `slate upgrade`. It is kept in a file, as the server that is asked for it is
 * stopped on the way: the one that runs afterwards tells the pages how it went.
 */
export interface UpdateRun {
  id: string;
  from: string;
  to: string;
  state: "running" | "done" | "failed";
  /** The process that does it; null until it has begun. */
  pid: number | null;
  startedAt: string;
  finishedAt: string | null;
  /** Why it failed, as `slate upgrade` says it. */
  error: string | null;
}

/** How long the process that does an update may take to begin. */
const BEGIN_MS = 30_000;
/** Past this a process of that number is taken for another one, given the same number since. */
const LONGEST_MS = 30 * 60_000;

export function updateRunPath(home: string): string {
  return path.join(home, "update-run.json");
}

/** What the program that does the update prints. */
export function updateLogPath(home: string): string {
  return path.join(home, "logs", "update.log");
}

export function newUpdateRun(from: string, to: string, pid: number | null = null): UpdateRun {
  return { id: randomUUID(), from, to, state: "running", pid, startedAt: new Date().toISOString(), finishedAt: null, error: null };
}

export function writeUpdateRun(home: string, run: UpdateRun): void {
  const file = updateRunPath(home);
  // In one step: the server reads it while the update writes it.
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(run), { mode: 0o600 });
  renameSync(next, file);
}

/** The last update, if there was one. One whose process is gone without a word has failed. */
export function readUpdateRun(home: string, now = Date.now()): UpdateRun | null {
  let run: UpdateRun;
  try {
    run = JSON.parse(readFileSync(updateRunPath(home), "utf8")) as UpdateRun;
  } catch {
    return null;
  }
  if (typeof run?.id !== "string" || typeof run.to !== "string") return null;
  if (run.state !== "running") return run;
  const age = now - Date.parse(run.startedAt);
  const alive = run.pid === null ? age < BEGIN_MS : age < LONGEST_MS && isAlive(run.pid);
  return alive ? run : { ...run, state: "failed", error: "The update stopped before it was finished." };
}

/** Held for the moment it takes to look and write; older than this, whoever held it is gone. */
const HELD_MS = 5_000;

/** Makes `run` the one there is, unless another is running. A page's server and a terminal may ask at once: one gets it. */
export function claimUpdateRun(home: string, run: UpdateRun): boolean {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = `${updateRunPath(home)}.lock`;
  for (;;) {
    try {
      writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
    if (since !== undefined && Date.now() - since > HELD_MS) rmSync(lock, { force: true });
    else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  try {
    const now = readUpdateRun(home);
    if (now?.state === "running" && now.id !== run.id) return false;
    writeUpdateRun(home, run);
    return true;
  } finally {
    rmSync(lock, { force: true });
  }
}

/** How the server has slate updated; the CLI brings it, as it knows how it was installed and how it is started. */
export interface Updater {
  /** The version installed now, which a server started before that does not run yet. */
  installed(): string;
  /** The steps to take by hand, where slate cannot update itself; null where it can. */
  byHand(): Promise<string[] | null>;
  /** Starts the program that does update `id`, which outlives this server. */
  launch(id: string): Promise<void>;
}
