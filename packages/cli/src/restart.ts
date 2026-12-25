import { existsSync } from "node:fs";
import path from "node:path";
import { compareVersions } from "@slate/server";
import { startDaemon } from "./commands.js";
import { BIN, START_TIMEOUT_MS, logFile } from "./daemon.js";
import { stopServer } from "./lifecycle.js";
import { DEFAULT_PORT, baseUrl, waitForHealth } from "./local.js";
import { type ServiceManager, currentSpec } from "./service.js";
import { type InstallMethod, detectInstall, globalEntries, real } from "./upgrade.js";
import { versionOf } from "./version.js";

/** The version of the program at `bin`, or null when it is gone or has none. */
function versionAt(bin: string): string | null {
  try {
    const version: unknown = existsSync(bin) ? versionOf(bin) : null;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** Whether `bin` is in an installed package; a checkout that `npm link` puts in the global root is not. */
const isPackage = (bin: string) => real(bin).endsWith(path.join("node_modules", "slateboard", "dist", "bin.js"));

/**
 * Restarts the service with the installed version. pnpm keeps each version in a folder of its own, so after a `pnpm add -g`
 * by hand the unit still names the one before, or a folder that is gone: the unit is written again for this program, with
 * its port and its data folder. Never for an older program, which could not open a database the newer one has migrated, and
 * only for a global install: a checkout or npx must not take the service over.
 */
export async function restartService(
  service: ServiceManager,
  bin = BIN,
  detect: (bin: string) => Promise<InstallMethod | null> = detectInstall,
): Promise<void> {
  const unit = service.unit();
  if (!unit || real(unit.bin) === real(bin)) return service.restart();
  const runs = versionAt(unit.bin);
  const mine = versionAt(bin);
  const notNewer = runs !== null && mine !== null && compareVersions(mine, runs) <= 0;
  const method = !notNewer && isPackage(bin) ? await detect(bin) : null;
  if (!method) {
    console.error(`slate: the service runs ${unit.bin}, not this program (${bin}); \`slate service install\` makes it run this one`);
    return service.restart();
  }
  // As `slate upgrade` does: the server is gone before the new one wants its port and its lock.
  await stopServer(service, unit.home ? { home: unit.home } : {});
  const entry = globalEntries(method.root).find((e) => real(e) === real(bin)) ?? bin;
  await service.install(
    currentSpec({ bin: entry, ...(unit.port !== undefined ? { port: unit.port } : {}), ...(unit.home ? { home: unit.home } : {}) }),
  );
  console.log(`the service ran ${unit.bin}; it now runs ${entry}`);
}

export async function restartCommand(service: ServiceManager | null, port: number): Promise<number> {
  if (service?.installed()) {
    await restartService(service);
    const servicePort = service.unit()?.port ?? DEFAULT_PORT;
    const up = await waitForHealth(servicePort, START_TIMEOUT_MS);
    if (!up) {
      console.error(`slate: the service did not come back on ${baseUrl(servicePort)}; see ${logFile()}`);
      return 1;
    }
    console.log(`slate ${up.version} restarted at ${baseUrl(servicePort)} (pid ${up.pid}, service)`);
    return 0;
  }
  const stopped = await stopServer(null);
  return startDaemon(stopped.port ?? port, null);
}
