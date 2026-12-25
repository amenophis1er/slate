import { existsSync } from "node:fs";
import path from "node:path";
import { portAndBin } from "./launchd.js";
import { mustRun } from "./run.js";
import { type InstalledUnit, type Platform, type PlatformOptions, type UnitSpec, serviceArgs } from "./unit.js";

export const SYSTEMD_UNIT = "slate.service";

/** A double-quoted systemd word: backslash and quote escaped, `%` specifiers and `$` expansion disabled. */
const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
/** The inside of a `quote`d word, as it was. */
const unquote = (s: string) => s.replace(/\\(.)/g, "$1").replace(/%%/g, "%").replace(/\$\$/g, "$");
/** For settings that take a path as the rest of the line and reject quotes (WorkingDirectory=, StandardOutput=append:). */
const noSpecifiers = (s: string) => s.replace(/%/g, "%%");

export function renderSystemdUnit(spec: UnitSpec): string {
  return `[Unit]
Description=slate local roadmap board

[Service]
Type=simple
ExecStart=${serviceArgs(spec).map(quote).join(" ")}
Environment=${quote(`SLATE_HOME=${spec.home}`)}
Environment=${quote(`PATH=${spec.pathEnv}`)}
WorkingDirectory=${noSpecifiers(spec.home)}
Restart=on-failure
RestartSec=2
StandardOutput=append:${noSpecifiers(spec.logFile)}
StandardError=append:${noSpecifiers(spec.logFile)}

[Install]
WantedBy=default.target
`;
}

export function parseSystemdUnit(unit: string): InstalledUnit | null {
  const line = /^ExecStart=(.*)$/m.exec(unit)?.[1];
  if (!line) return null;
  const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) =>
    m[1] !== undefined ? unquote(m[1]) : m[2]!,
  );
  const parsed = portAndBin(words);
  const home = /^Environment="SLATE_HOME=((?:[^"\\]|\\.)*)"$/m.exec(unit)?.[1];
  return parsed && home ? { ...parsed, home: unquote(home) } : parsed;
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
      if (!existsSync(unitPath)) return;
      // A unit systemd could not load ("bad-setting") cannot be stopped; it must still be replaceable and removable.
      const result = await run("systemctl", ["--user", "disable", "--now", SYSTEMD_UNIT]);
      if (result.code !== 0 && !/not loaded|does not exist|not found/i.test(result.stderr + result.stdout)) {
        await systemctl("disable", "--now", SYSTEMD_UNIT);
      }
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
