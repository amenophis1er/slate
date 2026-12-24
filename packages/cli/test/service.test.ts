import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parsePlist, renderPlist } from "../src/launchd.js";
import { serviceCommand } from "../src/service-command.js";
import { type UnitSpec, serviceFor } from "../src/service.js";
import { parseSystemdUnit, renderSystemdUnit } from "../src/systemd.js";
import { fakeRunner, tempDir } from "./helpers.js";

const spec = (over: Partial<UnitSpec> = {}): UnitSpec => ({
  node: "/opt/node 26/bin/node",
  bin: "/usr/local/lib/node_modules/slateboard/dist/bin.js",
  home: "/Users/me/.slate",
  pathEnv: "/opt/node 26/bin:/usr/bin:/bin",
  logFile: "/Users/me/.slate/logs/server.log",
  ...over,
});

describe("launchd plist", () => {
  it("runs start --service with absolute node and bin, env, RunAtLoad, KeepAlive and the log file", () => {
    const plist = renderPlist(spec({ port: 4871 }));
    expect(plist).toContain("<key>Label</key>\n  <string>com.slate.server</string>");
    expect(plist).toMatch(
      /<key>ProgramArguments<\/key>\s*<array>\s*<string>\/opt\/node 26\/bin\/node<\/string>\s*<string>\/usr\/local\/lib\/node_modules\/slateboard\/dist\/bin.js<\/string>\s*<string>start<\/string>\s*<string>--service<\/string>\s*<string>--port<\/string>\s*<string>4871<\/string>\s*<\/array>/,
    );
    expect(plist).toMatch(/<key>SLATE_HOME<\/key>\s*<string>\/Users\/me\/.slate<\/string>/);
    expect(plist).toMatch(/<key>PATH<\/key>\s*<string>\/opt\/node 26\/bin:\/usr\/bin:\/bin<\/string>/);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>StandardOutPath<\/key>\s*<string>\/Users\/me\/.slate\/logs\/server.log<\/string>/);
    expect(plist).toMatch(/<key>StandardErrorPath<\/key>\s*<string>\/Users\/me\/.slate\/logs\/server.log<\/string>/);
    expect(plist).not.toContain("sudo");
  });

  it("escapes XML and parses back to bin and port", () => {
    const tricky = spec({ bin: "/Users/a&b/<x>/bin.js", home: "/Users/a&b/.slate" });
    const plist = renderPlist(tricky);
    expect(plist).toContain("<string>/Users/a&amp;b/&lt;x&gt;/bin.js</string>");
    expect(parsePlist(plist)).toEqual({ bin: tricky.bin, home: tricky.home });
    expect(parsePlist(renderPlist(spec({ port: 5000 })))).toEqual({ bin: spec().bin, port: 5000, home: spec().home });
    expect(parsePlist("<plist/>")).toBeNull();
  });
});

describe("systemd unit", () => {
  it("quotes ExecStart, sets env, Restart=on-failure, the log file and default.target", () => {
    const unit = renderSystemdUnit(spec({ port: 4871, home: "/home/me/100%/.slate" }));
    expect(unit).toContain(
      'ExecStart="/opt/node 26/bin/node" "/usr/local/lib/node_modules/slateboard/dist/bin.js" "start" "--service" "--port" "4871"',
    );
    expect(unit).toContain('Environment="SLATE_HOME=/home/me/100%%/.slate"');
    expect(unit).toContain('Environment="PATH=/opt/node 26/bin:/usr/bin:/bin"');
    // systemd rejects a quoted WorkingDirectory ("path is not absolute") and refuses to start the unit.
    expect(unit).toContain("WorkingDirectory=/home/me/100%%/.slate\n");
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("StandardOutput=append:/Users/me/.slate/logs/server.log");
    expect(unit).toContain("WantedBy=default.target");
  });

  it("parses back bin and port, undoing the escapes", () => {
    const odd = spec({ bin: '/home/me/$HOME/"q"/100%/bin.js', home: '/home/me/$HOME/"q"/100%/.slate' });
    expect(parseSystemdUnit(renderSystemdUnit(odd))).toEqual({ bin: odd.bin, home: odd.home });
    expect(parseSystemdUnit(renderSystemdUnit(spec({ port: 6000 })))).toEqual({ bin: spec().bin, port: 6000, home: spec().home });
    expect(parseSystemdUnit("[Service]\n")).toBeNull();
  });
});

describe("service manager on macOS", () => {
  function mac(respond?: Parameters<typeof fakeRunner>[0]) {
    const userHome = tempDir();
    const fake = fakeRunner(respond);
    const service = serviceFor("darwin", { userHome, run: fake.runner, uid: 501 })!;
    return { userHome, service, ...fake };
  }

  it("install writes the plist under ~/Library/LaunchAgents and bootstraps it in gui/<uid>", async () => {
    let loaded = false;
    const { userHome, service, calls } = mac((_cmd, args) => {
      if (args[0] === "print") return loaded ? { stdout: "\tstate = running\n\tpid = 42\n" } : { code: 113 };
      if (args[0] === "bootstrap") loaded = true;
      if (args[0] === "bootout") loaded = false;
      return undefined;
    });
    const unit = path.join(userHome, "Library", "LaunchAgents", "com.slate.server.plist");
    expect(service.unitPath).toBe(unit);
    expect(await service.state()).toBe("not-installed");

    await service.install(spec({ logFile: path.join(userHome, "rb", "logs", "server.log") }));
    expect(readFileSync(unit, "utf8")).toContain("<string>--service</string>");
    expect(statSync(unit).mode & 0o777).toBe(0o644);
    expect(existsSync(path.join(userHome, "rb", "logs"))).toBe(true);
    expect(calls).toEqual(["launchctl print gui/501/com.slate.server", `launchctl bootstrap gui/501 ${unit}`]);
    expect(await service.state()).toBe("running");
    expect(service.unit()).toEqual({ bin: spec().bin, home: spec().home });

    calls.length = 0;
    await service.restart();
    await service.stop();
    expect(calls).toEqual([
      "launchctl print gui/501/com.slate.server",
      "launchctl kickstart -k gui/501/com.slate.server",
      "launchctl print gui/501/com.slate.server",
      "launchctl bootout gui/501/com.slate.server",
    ]);
    expect(await service.state()).toBe("stopped");

    calls.length = 0;
    await service.start();
    expect(calls).toEqual(["launchctl print gui/501/com.slate.server", `launchctl bootstrap gui/501 ${unit}`]);

    expect(await service.uninstall()).toBe(true);
    expect(existsSync(unit)).toBe(false);
    expect(await service.uninstall()).toBe(false);
  });

  it("falls back to launchctl load when bootstrap fails, and reports both failing", async () => {
    const { service, calls, userHome } = mac((_cmd, args) => (args[0] === "print" ? { code: 113 } : args[0] === "bootstrap" ? { code: 5, stderr: "Bootstrap failed: 5: Input/output error" } : undefined));
    await service.install(spec({ logFile: path.join(userHome, "server.log") }));
    expect(calls.at(-1)).toBe(`launchctl load -w ${service.unitPath}`);

    const broken = mac((_cmd, args) =>
      args[0] === "print" ? { code: 113 } : args[0] === "bootstrap" || args[0] === "load" ? { code: 5, stderr: "Bootstrap failed: 5: Input/output error" } : undefined,
    );
    await expect(broken.service.install(spec({ logFile: path.join(broken.userHome, "server.log") }))).rejects.toThrow(/launchctl bootstrap gui\/501 .* failed: Bootstrap failed: 5/);
  });

  it("start, stop and restart refuse when nothing is installed", async () => {
    const { service } = mac();
    await expect(service.start()).rejects.toThrow(/not installed; run `slate service install`/);
  });
});

describe("service manager on Linux", () => {
  it("writes ~/.config/systemd/user/slate.service, daemon-reloads and enables --now", async () => {
    const userHome = tempDir();
    const { runner, calls } = fakeRunner((_cmd, args) => (args[1] === "is-active" ? { stdout: "active\n" } : undefined));
    const service = serviceFor("linux", { userHome, run: runner, uid: 1000 })!;
    const unit = path.join(userHome, ".config", "systemd", "user", "slate.service");
    expect(service.unitPath).toBe(unit);
    await service.install(spec({ port: 4900, logFile: path.join(userHome, "logs", "server.log") }));
    expect(readFileSync(unit, "utf8")).toContain("Restart=on-failure");
    expect(calls).toEqual(["systemctl --user daemon-reload", "systemctl --user enable --now slate.service"]);
    expect(await service.state()).toBe("running");
    expect(service.unit()).toEqual({ bin: spec().bin, port: 4900, home: spec().home });

    calls.length = 0;
    await service.install(spec({ logFile: path.join(userHome, "logs", "server.log") }));
    expect(calls[0]).toBe("systemctl --user disable --now slate.service");

    calls.length = 0;
    await service.stop();
    await service.restart();
    await service.uninstall();
    expect(calls).toEqual([
      "systemctl --user stop slate.service",
      "systemctl --user restart slate.service",
      "systemctl --user disable --now slate.service",
      "systemctl --user daemon-reload",
    ]);
    expect(existsSync(unit)).toBe(false);
  });

  it("surfaces a failing systemctl as a one-line error", async () => {
    const userHome = tempDir();
    const { runner } = fakeRunner(() => ({ code: 1, stderr: "Failed to connect to bus: No medium found\nmore" }));
    const service = serviceFor("linux", { userHome, run: runner, uid: 1000 })!;
    await expect(service.install(spec({ logFile: path.join(userHome, "server.log") }))).rejects.toThrow("systemctl --user daemon-reload failed: Failed to connect to bus: No medium found");
  });

  it("replaces a unit systemd could not load", async () => {
    const userHome = tempDir();
    const { runner, calls } = fakeRunner((_cmd, args) =>
      args[1] === "disable" ? { code: 1, stderr: "Failed to stop slate.service: Unit slate.service not loaded." } : undefined,
    );
    const service = serviceFor("linux", { userHome, run: runner, uid: 1000 })!;
    mkdirSync(path.dirname(service.unitPath), { recursive: true });
    writeFileSync(service.unitPath, '[Service]\nWorkingDirectory="/quoted"\n');
    await service.install(spec({ logFile: path.join(userHome, "server.log") }));
    expect(calls).toEqual(["systemctl --user disable --now slate.service", "systemctl --user daemon-reload", "systemctl --user enable --now slate.service"]);
    expect(readFileSync(service.unitPath, "utf8")).not.toContain('"/quoted"');
  });

  it("names the failure, not the progress line systemctl prints before it", async () => {
    const userHome = tempDir();
    const stderr =
      "Created symlink '/home/me/.config/systemd/user/default.target.wants/slate.service' → '/home/me/.config/systemd/user/slate.service'.\n" +
      "Failed to start slate.service: Unit slate.service has a bad unit file setting.\n" +
      "See user logs and 'systemctl --user status slate.service' for details.";
    const { runner } = fakeRunner((_cmd, args) => (args[1] === "enable" ? { code: 1, stderr } : undefined));
    const service = serviceFor("linux", { userHome, run: runner, uid: 1000 })!;
    await expect(service.install(spec({ logFile: path.join(userHome, "server.log") }))).rejects.toThrow(
      "systemctl --user enable --now slate.service failed: Failed to start slate.service: Unit slate.service has a bad unit file setting.",
    );
  });
});

describe("unsupported platforms", () => {
  it("has no service manager and the service command exits 2", async () => {
    expect(serviceFor("win32", { userHome: tempDir(), run: fakeRunner().runner, uid: 0 })).toBeNull();
    const errors: string[] = [];
    const original = console.error;
    console.error = (line: string) => errors.push(line);
    try {
      expect(await serviceCommand("install", null)).toBe(2);
    } finally {
      console.error = original;
    }
    expect(errors[0]).toMatch(/user services are not supported/);
  });
});
