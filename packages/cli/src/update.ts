import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { type UpdateRun, type Updater, claimUpdateRun, newUpdateRun, readUpdateRun, updateLogPath, writeUpdateRun } from "@slate/server";
import { BIN } from "./daemon.js";
import { home } from "./local.js";
import { type Runner, mustRun, run } from "./run.js";
import { type ServiceManager, serviceFor } from "./service.js";
import { type InstallMethod, MANUAL_STEPS, type UpgradeDeps, detectInstall, globalEntries, upgrade } from "./upgrade.js";
import { versionOf } from "./version.js";

/** Tells `slate upgrade` which update, asked for in a page, it is. */
export const UPDATE_ID = "SLATE_UPDATE_ID";

/** `slate upgrade`, with how it goes kept for the pages; `id`: the one a page asked for. One at a time. */
export async function recorded(deps: UpgradeDeps, dir: string, id: string | null): Promise<number> {
  const last = readUpdateRun(dir);
  const asked = id !== null && last?.id === id ? last : null;
  let now: UpdateRun | null = asked && { ...asked, state: "running", pid: process.pid, error: null };
  if (now ? !claimUpdateRun(dir, now) : last?.state === "running") {
    deps.err("slate: another update is running; wait for it to finish");
    return 1;
  }
  const errors: string[] = [];
  let began = false;
  const finish = (error: string | null) => {
    // Another one took its place: how that goes is what is kept.
    if (now && readUpdateRun(dir)?.id === now.id) writeUpdateRun(dir, { ...now, state: error === null ? "done" : "failed", finishedAt: new Date().toISOString(), error });
  };
  let latest: string | null = null;
  const watched: UpgradeDeps = {
    ...deps,
    latest: async () => (latest = await deps.latest()),
    // From here on it changes something: nothing newer, or nothing to install it with, is not an update.
    stop: () => {
      const next = { ...(now ?? newUpdateRun(deps.version, latest!, process.pid)), to: latest! };
      // Another may have begun while npm was asked.
      if (!claimUpdateRun(dir, next)) throw new Error("another update is running; wait for it to finish");
      began = true;
      now = next;
      return deps.stop();
    },
    err: (line) => {
      errors.push(line.replace(/^slate: /, ""));
      deps.err(line);
    },
  };
  try {
    const code = await upgrade(watched, { check: false });
    // Installed by other means since: the server that asked is to be restarted, which its page says by itself.
    if (code === 0 && !began && asked && deps.version === asked.to) finish(null);
    else if (code === 0 && !began) finish(latest === null ? "npm does not have slateboard here." : `npm does not offer ${asked?.to ?? "a newer version"} here yet: its latest is ${latest}. Try again later.`);
    else finish(code === 0 ? null : errors.join("\n") || `slate upgrade exited ${code}`);
    return code;
  } catch (err) {
    finish(err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/** Starts `slate upgrade` for update `id` in a process that stopping the server leaves alone. */
export async function launchUpdate(id: string, service: ServiceManager | null, dir = home(), runner: Runner = run): Promise<void> {
  const log = updateLogPath(dir);
  mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  // systemd stops all that a service started with it, in a session of its own or not: there it runs as a unit of its own.
  if (service?.platform.kind === "systemd" && service.installed() && (await service.state()) === "running") {
    const env = { SLATE_HOME: dir, PATH: process.env.PATH ?? "", [UPDATE_ID]: id };
    // "%" begins a specifier in a property.
    const append = `append:${log.replace(/%/g, "%%")}`;
    await mustRun(runner, "systemd-run", [
      "--user",
      "--collect",
      "--quiet",
      `--unit=slate-update-${id}`,
      `--working-directory=${dir}`,
      `--property=StandardOutput=${append}`,
      `--property=StandardError=${append}`,
      ...Object.entries(env).map(([name, value]) => `--setenv=${name}=${value}`),
      process.execPath,
      BIN,
      "upgrade",
    ]);
    return;
  }
  const out = openSync(log, "a", 0o600);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [BIN, "upgrade"], { cwd: dir, detached: true, stdio: ["ignore", out, out], env: { ...process.env, SLATE_HOME: dir, [UPDATE_ID]: id } });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  } finally {
    closeSync(out);
  }
}

/**
 * Reads the version installed now. pnpm keeps each version in a folder of its own, so the files next to a running server
 * never change: it is read where the package manager has the current one, which is looked up once.
 */
export function installedNow(bin = BIN, detect: (bin: string) => Promise<InstallMethod | null> = detectInstall): () => string {
  let method: InstallMethod | null = null;
  let asked = false;
  return () => {
    if (!asked) {
      asked = true;
      void detect(bin).then((found) => (method = found), () => {});
    }
    const entry = method && globalEntries(method.root)[0];
    return versionOf(entry ?? bin);
  };
}

export function pageUpdater(service: ServiceManager | null = serviceFor()): Updater {
  const installed = installedNow();
  // Looked up while the server that runs is still the one installed: later it may not be found any more.
  installed();
  return {
    installed,
    byHand: async () => ((await detectInstall(BIN)) ? null : MANUAL_STEPS),
    launch: (id) => launchUpdate(id, service),
  };
}
