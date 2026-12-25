import type { Runner } from "./run.js";

/** What the unit runs: `<node> <bin> start --service [--port <n>]` with SLATE_HOME and PATH set. */
export interface UnitSpec {
  node: string;
  bin: string;
  home: string;
  pathEnv: string;
  logFile: string;
  port?: number;
}

/** What an installed unit file says it runs, and for which data folder. */
export interface InstalledUnit {
  bin: string;
  port?: number;
  home?: string;
}

/** The platform half of a service manager: the unit file and the init system commands. */
export interface Platform {
  kind: "launchd" | "systemd";
  unitPath: string;
  render(spec: UnitSpec): string;
  /** What a unit file runs, or null when it cannot be read. */
  parse(unit: string): InstalledUnit | null;
  /** Registers the written unit so it runs now and at login. */
  load(): Promise<void>;
  /** Stops and deregisters the unit; a no-op when it is not loaded. */
  unload(): Promise<void>;
  /** Called after the unit file was deleted. */
  removed(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  running(): Promise<boolean>;
}

export function serviceArgs(spec: UnitSpec): string[] {
  return [spec.node, spec.bin, "start", "--service", ...(spec.port !== undefined ? ["--port", String(spec.port)] : [])];
}

export interface PlatformOptions {
  userHome: string;
  run: Runner;
  uid: number;
}

