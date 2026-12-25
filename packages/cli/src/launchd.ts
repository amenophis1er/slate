import path from "node:path";
import { mustRun } from "./run.js";
import { type InstalledUnit, type Platform, type PlatformOptions, type UnitSpec, serviceArgs } from "./unit.js";

export const LAUNCHD_LABEL = "com.slate.server";

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const string = (s: string) => `<string>${escapeXml(s)}</string>`;

export function renderPlist(spec: UnitSpec): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  ${string(LAUNCHD_LABEL)}
  <key>ProgramArguments</key>
  <array>
${serviceArgs(spec)
  .map((a) => `    ${string(a)}`)
  .join("\n")}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>SLATE_HOME</key>
    ${string(spec.home)}
    <key>PATH</key>
    ${string(spec.pathEnv)}
  </dict>
  <key>WorkingDirectory</key>
  ${string(spec.home)}
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  ${string(spec.logFile)}
  <key>StandardErrorPath</key>
  ${string(spec.logFile)}
</dict>
</plist>
`;
}

export function parsePlist(plist: string): InstalledUnit | null {
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1];
  if (!array) return null;
  const args = [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => unescapeXml(m[1]!));
  const unit = portAndBin(args);
  const home = /<key>SLATE_HOME<\/key>\s*<string>([\s\S]*?)<\/string>/.exec(plist)?.[1];
  return unit && home ? { ...unit, home: unescapeXml(home) } : unit;
}

/** `[node, bin, "start", "--service", "--port", n]` back into its parts. */
export function portAndBin(args: string[]): { bin: string; port?: number } | null {
  const bin = args[1];
  if (!bin) return null;
  const i = args.indexOf("--port");
  const port = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isInteger(port) ? { bin, port } : { bin };
}

export function launchd({ userHome, run, uid }: PlatformOptions): Platform {
  const unitPath = path.join(userHome, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
  const domain = `gui/${uid}`;
  const target = `${domain}/${LAUNCHD_LABEL}`;

  const print = () => run("launchctl", ["print", target]);
  const loaded = async () => (await print()).code === 0;

  const load = async () => {
    const bootstrap = await run("launchctl", ["bootstrap", domain, unitPath]);
    if (bootstrap.code === 0) return;
    // Older macOS, or a session without a gui domain: fall back to the legacy verb.
    const legacy = await run("launchctl", ["load", "-w", unitPath]);
    if (legacy.code === 0 && !/error|failed/i.test(legacy.stderr)) return;
    const reason = (bootstrap.stderr || legacy.stderr).trim().split("\n")[0];
    throw new Error(`launchctl bootstrap ${domain} ${unitPath} failed: ${reason}`);
  };

  const unload = async () => {
    if (!(await loaded())) return;
    const bootout = await run("launchctl", ["bootout", target]);
    if (bootout.code === 0) return;
    await mustRun(run, "launchctl", ["unload", unitPath]);
  };

  return {
    kind: "launchd",
    unitPath,
    render: renderPlist,
    parse: parsePlist,
    load,
    unload,
    removed: async () => {},
    // KeepAlive restarts a job that merely exits, so stopping means booting it out; RunAtLoad brings it back at login.
    start: async () => {
      if (await loaded()) await mustRun(run, "launchctl", ["kickstart", target]);
      else await load();
    },
    stop: unload,
    restart: async () => {
      if (await loaded()) await mustRun(run, "launchctl", ["kickstart", "-k", target]);
      else await load();
    },
    running: async () => {
      const result = await print();
      return result.code === 0 && /^\s*state = running\s*$/m.test(result.stdout);
    },
  };
}
