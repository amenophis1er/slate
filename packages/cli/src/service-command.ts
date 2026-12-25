import { existsSync } from "node:fs";
import type { ServiceAction } from "./args.js";
import { START_TIMEOUT_MS, logFile } from "./daemon.js";
import { DEFAULT_PORT, baseUrl, health, liveLock, waitForHealth } from "./local.js";
import { stopServer } from "./lifecycle.js";
import { restartService } from "./restart.js";
import { type ServiceManager, type UnitSpec, currentSpec } from "./service.js";

export const UNSUPPORTED_EXIT = 2;

async function healthy(port: number, verb: string): Promise<number> {
  const up = await waitForHealth(port, START_TIMEOUT_MS);
  if (!up) {
    console.error(`slate: the service ${verb} but does not answer on ${baseUrl(port)}; see ${logFile()}`);
    return 1;
  }
  console.log(`slate ${up.version} running at ${baseUrl(port)} (pid ${up.pid}, service)`);
  return 0;
}

/** Writes and loads the unit, first stopping a detached server so the service can take the port and lock. */
export async function installService(service: ServiceManager, spec: UnitSpec): Promise<number> {
  if (!existsSync(spec.bin)) {
    console.error(`slate: ${spec.bin} does not exist; install slateboard (npm i -g slateboard) or build it first`);
    return 1;
  }
  const detached = !service.installed() ? liveLock(spec.home) : null;
  if (detached) {
    await stopServer(null, { home: spec.home });
    console.log(`stopped the detached server (pid ${detached.pid}) so the service can own it`);
  }
  await service.install(spec);
  console.log(`installed ${service.unitPath} (${service.platform.kind}); it starts at login`);
  return healthy(spec.port ?? DEFAULT_PORT, "was installed");
}

export async function serviceCommand(action: ServiceAction, service: ServiceManager | null, port?: number): Promise<number> {
  if (!service) {
    console.error(`slate: user services are not supported on ${process.platform}; use \`slate start --daemon\``);
    return UNSUPPORTED_EXIT;
  }
  const servicePort = () => service.unit()?.port ?? DEFAULT_PORT;
  switch (action) {
    case "install":
      return installService(service, currentSpec(port !== undefined ? { port } : {}));
    case "uninstall": {
      const removed = await service.uninstall();
      console.log(removed ? `uninstalled ${service.unitPath}` : "the slate service is not installed");
      return 0;
    }
    case "start":
      await service.start();
      return healthy(servicePort(), "started");
    case "restart":
      await restartService(service);
      return healthy(servicePort(), "restarted");
    case "stop":
      await service.stop();
      console.log("slate service stopped");
      return 0;
    case "status": {
      const state = await service.state();
      if (state === "not-installed") {
        console.log("slate service: not installed");
        return 0;
      }
      const unit = service.unit();
      const up = await health(servicePort());
      console.log(`slate service: installed, ${state} (${service.platform.kind})`);
      console.log(`  unit     ${service.unitPath}`);
      console.log(`  runs     ${unit?.bin ?? "unreadable unit"}`);
      console.log(`  health   ${up ? `ok, ${up.version} on ${baseUrl(servicePort())} (pid ${up.pid})` : `no answer on ${baseUrl(servicePort())}`}`);
      console.log(`  log      ${logFile()}`);
      return 0;
    }
  }
}
