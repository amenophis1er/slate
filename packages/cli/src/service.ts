import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { BIN, logFile } from "./daemon.js";
import { home } from "./local.js";
import { launchd } from "./launchd.js";
import { run } from "./run.js";
import { systemd } from "./systemd.js";
import type { InstalledUnit, Platform, PlatformOptions, UnitSpec } from "./unit.js";

export type { InstalledUnit, Platform, PlatformOptions, UnitSpec } from "./unit.js";

export type ServiceState = "not-installed" | "stopped" | "running";

export class ServiceManager {
  constructor(readonly platform: Platform) {}

  get unitPath(): string {
    return this.platform.unitPath;
  }

  installed(): boolean {
    return existsSync(this.unitPath);
  }

  /** What the installed unit runs. */
  unit(): InstalledUnit | null {
    try {
      return this.platform.parse(readFileSync(this.unitPath, "utf8"));
    } catch {
      return null;
    }
  }

  async state(): Promise<ServiceState> {
    if (!this.installed()) return "not-installed";
    return (await this.platform.running()) ? "running" : "stopped";
  }

  /** Writes (or rewrites) the unit and loads it so it runs now and at every login. */
  async install(spec: UnitSpec): Promise<void> {
    await this.platform.unload();
    mkdirSync(path.dirname(this.unitPath), { recursive: true });
    mkdirSync(path.dirname(spec.logFile), { recursive: true, mode: 0o700 });
    writeFileSync(this.unitPath, this.platform.render(spec), { mode: 0o644 });
    await this.platform.load();
  }

  async uninstall(): Promise<boolean> {
    if (!this.installed()) return false;
    await this.platform.unload();
    rmSync(this.unitPath, { force: true });
    await this.platform.removed();
    return true;
  }

  private requireInstalled(): void {
    if (!this.installed()) throw new Error("the slate service is not installed; run `slate service install`");
  }

  async start(): Promise<void> {
    this.requireInstalled();
    await this.platform.start();
  }

  async stop(): Promise<void> {
    this.requireInstalled();
    await this.platform.stop();
  }

  async restart(): Promise<void> {
    this.requireInstalled();
    await this.platform.restart();
  }
}

/** The service manager for this OS, or null where user services are not supported. */
export function serviceFor(
  os: NodeJS.Platform = process.platform,
  options: PlatformOptions = { userHome: homedir(), run, uid: process.getuid?.() ?? 0 },
): ServiceManager | null {
  if (os === "darwin") return new ServiceManager(launchd(options));
  if (os === "linux") return new ServiceManager(systemd(options));
  return null;
}

/** The unit for this install: the running node binary and bin.js, the resolved home (or the one given), and our PATH. */
export function currentSpec(options: { port?: number; bin?: string; home?: string } = {}): UnitSpec {
  const nodeDir = path.dirname(process.execPath);
  const pathParts = (process.env.PATH ?? "/usr/bin:/bin").split(path.delimiter).filter(Boolean);
  if (!pathParts.includes(nodeDir)) pathParts.unshift(nodeDir);
  return {
    node: process.execPath,
    bin: options.bin ?? BIN,
    home: options.home ?? home(),
    pathEnv: pathParts.join(path.delimiter),
    logFile: logFile(options.home),
    ...(options.port !== undefined ? { port: options.port } : {}),
  };
}
