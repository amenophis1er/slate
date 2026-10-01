import { existsSync } from "node:fs";
import path from "node:path";
import { portAndBin } from "./launchd.js";
import { mustRun } from "./run.js";
import { type Platform, type PlatformOptions, type UnitSpec, serviceArgs } from "./unit.js";

export const SYSTEMD_UNIT = "roadboard.service";

/** A double-quoted systemd word: backslash and quote escaped, `%` specifiers and `$` expansion disabled. */
const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
const noSpecifiers = (s: string) => s.replace(/%/g, "%%");

export function renderSystemdUnit(spec: UnitSpec): string {
  return `[Unit]
Description=roadboard local roadmap board

[Service]
Type=simple
ExecStart=${serviceArgs(spec).map(quote).join(" ")}
Environment=${quote(`ROADBOARD_HOME=${spec.home}`)}
Environment=${quote(`PATH=${spec.pathEnv}`)}
WorkingDirectory=${quote(spec.home)}
Restart=on-failure
RestartSec=2
StandardOutput=append:${noSpecifiers(spec.logFile)}
StandardError=append:${noSpecifiers(spec.logFile)}

[Install]
WantedBy=default.target
`;
}

export function parseSystemdUnit(unit: string): { bin: string; port?: number } | null {
  const line = /^ExecStart=(.*)$/m.exec(unit)?.[1];
  if (!line) return null;
  const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) =>
    m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1").replace(/%%/g, "%").replace(/\$\$/g, "$") : m[2]!,
  );
  return portAndBin(words);
}

export function systemd({ userHome, run }: PlatformOptions): Platform {
  const unitPath = path.join(userHome, ".config", "systemd", "user", SYSTEMD_UNIT);
  const systemctl = (...args: string[]) => mustRun(run, "systemctl", ["--user", ...args]);

  return {
    kind: "systemd",
    unitPath,
    render: renderSystemdUnit,
    parse: parseSystemdUnit,
    load: async () => {
      await systemctl("daemon-reload");
      await systemctl("enable", "--now", SYSTEMD_UNIT);
    },
    unload: async () => {
      if (existsSync(unitPath)) await systemctl("disable", "--now", SYSTEMD_UNIT);
    },
    removed: async () => {
      await systemctl("daemon-reload");
    },
    start: async () => {
      await systemctl("start", SYSTEMD_UNIT);
    },
    stop: async () => {
      await systemctl("stop", SYSTEMD_UNIT);
    },
    restart: async () => {
      await systemctl("restart", SYSTEMD_UNIT);
    },
    running: async () => (await run("systemctl", ["--user", "is-active", SYSTEMD_UNIT])).stdout.trim() === "active",
  };
}
