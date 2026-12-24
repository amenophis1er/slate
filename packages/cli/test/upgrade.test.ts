import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { newUpdateRun, readUpdateRun, writeUpdateCache, writeUpdateRun } from "@slate/server";
import { describe, expect, it } from "vitest";
import type { Command } from "../src/args.js";
import { ServiceManager } from "../src/service.js";
import { systemd } from "../src/systemd.js";
import { installedNow, launchUpdate, recorded } from "../src/update.js";
import { tellOfUpdate } from "../src/update-notice.js";
import { type InstallMethod, type Previous, type UpgradeDeps, detectInstall, globalEntries, npmLatest, upgrade } from "../src/upgrade.js";
import { fakeRunner, tempDir } from "./helpers.js";

function fakeDeps(over: Partial<UpgradeDeps> = {}) {
  const log: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const previous: Previous = { running: true, service: false, port: 4848 };
  const deps: UpgradeDeps = {
    version: "0.1.0",
    latest: async () => "0.2.0",
    detect: async () => ({ manager: "npm", root: "/g/lib/node_modules" }),
    stop: async () => {
      log.push("stop");
      return previous;
    },
    backup: () => {
      log.push("backup");
      return "/h/backups/slate-0.1.0-x.db";
    },
    markPending: (b) => void log.push(`mark ${b}`),
    clearPending: () => void log.push("clear"),
    install: async (m: InstallMethod, v: string) => {
      log.push(`install ${m.manager} ${v}`);
      return "/g/lib/node_modules/slateboard/dist/bin.js";
    },
    installedVersion: async () => "0.2.0",
    start: async (_p, bin) => {
      log.push(`start ${bin ?? "old"}`);
      return { ok: true, version: bin ? "0.2.0" : "0.1.0", pid: 9, schemaVersion: 2 };
    },
    out: (l) => void out.push(l),
    err: (l) => void err.push(l),
    ...over,
  };
  return { deps, log, out, err };
}

describe("upgrade --check", () => {
  it("reports an available update without touching anything", async () => {
    const { deps, log, out } = fakeDeps();
    expect(await upgrade(deps, { check: true })).toBe(0);
    expect(out).toEqual(["update available: 0.1.0 -> 0.2.0; run `slate upgrade`"]);
    expect(log).toEqual([]);
  });

  it("says up to date, handles an unpublished package and registry errors", async () => {
    const same = fakeDeps({ latest: async () => "0.1.0" });
    expect(await upgrade(same.deps, { check: true })).toBe(0);
    expect(same.out).toEqual(["slate 0.1.0 is up to date"]);

    const unpublished = fakeDeps({ latest: async () => null });
    expect(await upgrade(unpublished.deps, { check: false })).toBe(0);
    expect(unpublished.out[0]).toMatch(/not published on the npm registry yet/);
    expect(unpublished.log).toEqual([]);

    const offline = fakeDeps({ latest: async () => Promise.reject(new Error("getaddrinfo ENOTFOUND")) });
    expect(await upgrade(offline.deps, { check: true })).toBe(1);
    expect(offline.err).toEqual(["slate: could not check the registry: getaddrinfo ENOTFOUND"]);
  });
});

describe("upgrade", () => {
  it("stops, backs up, marks the backup, installs, starts the new bin and prints both versions", async () => {
    const { deps, log, out } = fakeDeps();
    expect(await upgrade(deps, { check: false })).toBe(0);
    expect(log).toEqual(["stop", "backup", "mark /h/backups/slate-0.1.0-x.db", "install npm 0.2.0", "start /g/lib/node_modules/slateboard/dist/bin.js"]);
    expect(out).toEqual([
      "backed up the database to /h/backups/slate-0.1.0-x.db",
      "upgraded slate 0.1.0 -> 0.2.0",
      "health: ok, schema 2, pid 9, http://127.0.0.1:4848",
    ]);
  });

  it("prints manual steps and changes nothing for an unknown install method", async () => {
    const { deps, log, err } = fakeDeps({ detect: async () => null });
    expect(await upgrade(deps, { check: false })).toBe(1);
    expect(err[0]).toMatch(/cannot upgrade itself/);
    expect(err.join("\n")).toContain("npm i -g slateboard@latest");
    expect(log).toEqual([]);
  });

  it("restarts the old version and clears the marker when the install fails", async () => {
    const { deps, log, err } = fakeDeps({ install: async () => Promise.reject(new Error("EACCES")) });
    expect(await upgrade(deps, { check: false })).toBe(1);
    expect(log).toEqual(["stop", "backup", "mark /h/backups/slate-0.1.0-x.db", "clear", "start old"]);
    expect(err).toEqual(["slate: npm install failed, still on 0.1.0: EACCES"]);
  });

  it("does not install when the backup fails", async () => {
    const { deps, log, err } = fakeDeps({
      backup: () => {
        throw new Error("disk full");
      },
    });
    expect(await upgrade(deps, { check: false })).toBe(1);
    expect(log).toEqual(["stop", "start old"]);
    expect(err[0]).toMatch(/backup failed, nothing was changed: disk full/);
  });

  it("fails non-zero and points at the backup when the new server does not come up", async () => {
    const { deps, err } = fakeDeps({ start: async () => null });
    expect(await upgrade(deps, { check: false })).toBe(1);
    expect(err[0]).toMatch(/upgraded to 0.2.0 but the server did not come up; see .*server.log\. A failed migration restores \/h\/backups/);
  });

  it("does not start a server that was not running", async () => {
    const { deps, log, out } = fakeDeps({ stop: async () => ({ running: false, service: false, port: 4848 }), backup: () => null });
    expect(await upgrade(deps, { check: false })).toBe(0);
    expect(log).toEqual(["install npm 0.2.0"]);
    expect(out).toEqual(["upgraded slate 0.1.0 -> 0.2.0; the database migrates when the server next starts"]);
  });
});

describe("npmLatest", () => {
  it("reads the version from npm view --json", async () => {
    const { runner, calls } = fakeRunner(() => ({ stdout: '"0.3.1"\n' }));
    expect(await npmLatest(runner)).toBe("0.3.1");
    expect(calls).toEqual(["npm view slateboard version --json"]);
  });

  it("treats E404 as not published and other failures as errors", async () => {
    const notFound = fakeRunner(() => ({ code: 1, stdout: '{"error":{"code":"E404"}}', stderr: "npm error code E404\nnpm error 404 Not Found" }));
    expect(await npmLatest(notFound.runner)).toBeNull();
    const offline = fakeRunner(() => ({ code: 1, stderr: "npm error code ENOTFOUND\nnpm error network" }));
    await expect(npmLatest(offline.runner)).rejects.toThrow("npm error code ENOTFOUND");
  });
});

describe("detectInstall", () => {
  it("finds the package manager whose global root holds the running bin, through symlinks", async () => {
    const root = tempDir();
    const npmRoot = path.join(root, "npm", "lib", "node_modules");
    const pnpmRoot = path.join(root, "pnpm", "global", "5", "node_modules");
    const store = path.join(pnpmRoot, ".pnpm", "slateboard@0.1.0", "node_modules", "slateboard", "dist");
    mkdirSync(npmRoot, { recursive: true });
    mkdirSync(store, { recursive: true });
    writeFileSync(path.join(store, "bin.js"), "");
    symlinkSync(path.dirname(store), path.join(pnpmRoot, "slateboard"));

    const { runner } = fakeRunner((cmd) => ({ stdout: `${cmd === "npm" ? npmRoot : pnpmRoot}\n` }));
    expect(await detectInstall(path.join(pnpmRoot, "slateboard", "dist", "bin.js"), runner)).toEqual({ manager: "pnpm", root: pnpmRoot });
    expect(await detectInstall(path.join(root, "elsewhere", "bin.js"), runner)).toBeNull();

    const noPnpm = fakeRunner((cmd) => (cmd === "npm" ? { stdout: npmRoot } : { code: 127 }));
    mkdirSync(path.join(npmRoot, "slateboard", "dist"), { recursive: true });
    expect(await detectInstall(path.join(npmRoot, "slateboard", "dist", "bin.js"), noPnpm.runner)).toEqual({ manager: "npm", root: npmRoot });
  });

  it("finds a pnpm 11 install, whose package lives in the store outside `pnpm root -g`", async () => {
    // pnpm 11: <home>/global/v11/<hash>/node_modules/slateboard -> <home>/store/v11/links/.../slateboard
    const home = tempDir();
    const pnpmRoot = path.join(home, "global", "v11");
    const pkg = path.join(home, "store", "v11", "links", "@", "slateboard", "0.1.0", "abc", "node_modules", "slateboard");
    mkdirSync(path.join(pkg, "dist"), { recursive: true });
    writeFileSync(path.join(pkg, "dist", "bin.js"), "");
    const group = path.join(pnpmRoot, "127d3-1a2234170cf", "node_modules");
    mkdirSync(group, { recursive: true });
    symlinkSync(pkg, path.join(group, "slateboard"));

    const entry = path.join(group, "slateboard", "dist", "bin.js");
    expect(globalEntries(pnpmRoot)).toEqual([entry]);
    const { runner } = fakeRunner((cmd) => (cmd === "pnpm" ? { stdout: `${pnpmRoot}\n` } : { stdout: path.join(home, "npm") }));
    // The running bin.js is the store path (Node resolves symlinks for the main module).
    expect(await detectInstall(path.join(pkg, "dist", "bin.js"), runner)).toEqual({ manager: "pnpm", root: pnpmRoot });
  });

  it("takes the folder pnpm 11 links to before one a failed install left behind", () => {
    const root = tempDir();
    const entry = (dir: string) => path.join(root, dir, "node_modules", "slateboard", "dist", "bin.js");
    for (const dir of ["1a-left", "2b-installed"]) {
      mkdirSync(path.dirname(entry(dir)), { recursive: true });
      writeFileSync(entry(dir), "");
    }
    symlinkSync("2b-installed", path.join(root, "cc8d005a"));
    expect(globalEntries(root)).toEqual([entry("2b-installed"), entry("1a-left")]);
  });
});

describe("an update kept for the pages", () => {
  it("is recorded as it runs, and how it ended", async () => {
    const dir = tempDir();
    let during: unknown;
    const { deps } = fakeDeps({
      backup: () => {
        during = readUpdateRun(dir);
        return null;
      },
    });
    expect(await recorded(deps, dir, null)).toBe(0);
    expect(during).toMatchObject({ state: "running", from: "0.1.0", to: "0.2.0", pid: process.pid });
    expect(readUpdateRun(dir)).toMatchObject({ state: "done", error: null });

    const failing = fakeDeps({ install: async () => Promise.reject(new Error("EACCES")) });
    expect(await recorded(failing.deps, dir, null)).toBe(1);
    expect(readUpdateRun(dir)).toMatchObject({ state: "failed", error: "npm install failed, still on 0.1.0: EACCES" });

    const thrown = fakeDeps({ start: async () => Promise.reject(new Error("launchctl bootstrap failed")) });
    await expect(recorded(thrown.deps, dir, null)).rejects.toThrow("launchctl");
    expect(readUpdateRun(dir)).toMatchObject({ state: "failed", error: "launchctl bootstrap failed" });
  });

  it("goes on with the one a page asked for, whatever comes of it", async () => {
    const dir = tempDir();
    const asked = newUpdateRun("0.1.0", "0.2.0");
    writeUpdateRun(dir, asked);
    expect(await recorded(fakeDeps({ latest: async () => Promise.reject(new Error("offline")) }).deps, dir, asked.id)).toBe(1);
    expect(readUpdateRun(dir)).toMatchObject({ id: asked.id, state: "failed", error: "could not check the registry: offline" });
  });

  it("lets one run at a time, and records none when nothing is to be done", async () => {
    const dir = tempDir();
    expect(await recorded(fakeDeps({ latest: async () => "0.1.0" }).deps, dir, null)).toBe(0);
    expect(readUpdateRun(dir)).toBeNull();
    const other = newUpdateRun("0.1.0", "0.2.0", process.pid);
    writeUpdateRun(dir, other);
    const { deps, log, err } = fakeDeps();
    expect(await recorded(deps, dir, null)).toBe(1);
    expect(log).toEqual([]);
    expect(err).toEqual(["slate: another update is running; wait for it to finish"]);
    expect(readUpdateRun(dir)).toEqual(other);
  });

  it("gives way to one that began while npm was asked, before anything is stopped", async () => {
    const dir = tempDir();
    const other = newUpdateRun("0.1.0", "0.2.0", process.pid);
    const { deps, log } = fakeDeps({
      detect: async () => {
        writeUpdateRun(dir, other);
        return { manager: "npm", root: "/g" };
      },
    });
    await expect(recorded(deps, dir, null)).rejects.toThrow("another update is running");
    expect(log).toEqual([]);
    expect(readUpdateRun(dir)).toEqual(other);
  });

  it("tells the page when npm here does not have the version it offered", async () => {
    const dir = tempDir();
    const asked = newUpdateRun("0.1.0", "0.2.0");
    writeUpdateRun(dir, asked);
    const { deps, log } = fakeDeps({ latest: async () => "0.1.0" });
    expect(await recorded(deps, dir, asked.id)).toBe(0);
    expect(log).toEqual([]);
    expect(readUpdateRun(dir)).toMatchObject({ state: "failed", error: "npm does not offer 0.2.0 here yet: its latest is 0.1.0. Try again later." });
  });

  it("has nothing to say against a version that was installed by hand meanwhile", async () => {
    const dir = tempDir();
    const asked = newUpdateRun("0.1.0", "0.2.0");
    writeUpdateRun(dir, asked);
    expect(await recorded(fakeDeps({ version: "0.2.0" }).deps, dir, asked.id)).toBe(0);
    expect(readUpdateRun(dir)).toMatchObject({ state: "done", error: null });
  });

  it("reads the installed version where pnpm has the current one, not next to the server that runs", async () => {
    const root = tempDir();
    const install = (version: string) => {
      const pkg = path.join(root, "store", version, "slateboard");
      mkdirSync(path.join(pkg, "dist"), { recursive: true });
      writeFileSync(path.join(pkg, "dist", "bin.js"), "");
      writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ version }));
      mkdirSync(path.join(root, "global"), { recursive: true });
      rmSync(path.join(root, "global", "slateboard"), { force: true });
      symlinkSync(pkg, path.join(root, "global", "slateboard"));
      return path.join(pkg, "dist", "bin.js");
    };
    const installed = installedNow(install("0.1.0"), async () => ({ manager: "pnpm", root: path.join(root, "global") }));
    installed();
    await Promise.resolve();
    expect(installed()).toBe("0.1.0");
    install("0.2.0");
    expect(installed()).toBe("0.2.0");
  });

  it("runs as a unit of its own under systemd, which stops all that a service started", async () => {
    const dir = tempDir();
    const unit = path.join(dir, ".config", "systemd", "user");
    mkdirSync(unit, { recursive: true });
    writeFileSync(path.join(unit, "slate.service"), "");
    const { runner, calls } = fakeRunner((_cmd, args) => (args.includes("is-active") ? { stdout: "active\n" } : {}));
    await launchUpdate("abc", new ServiceManager(systemd({ userHome: dir, run: runner, uid: 1 })), dir, runner);
    const call = calls.at(-1)!;
    expect(call).toMatch(/^systemd-run --user --collect --quiet --unit=slate-update-abc /);
    expect(call).toContain(`--setenv=SLATE_HOME=${dir} `);
    expect(call).toContain("--setenv=SLATE_UPDATE_ID=abc ");
    expect(call).toMatch(/bin\.js upgrade$/);
  });
});

describe("the word on a newer version after a command", () => {
  const ls = { name: "ls" } as Command;
  const DAY = 24 * 60 * 60 * 1000;
  const tell = async (dir: string, cmd: Command, over: Parameters<typeof tellOfUpdate>[2] = {}) => {
    const said: string[] = [];
    await tellOfUpdate(cmd, "0.1.0", { dir, env: {}, tty: true, say: (l) => void said.push(l), ...over });
    return said;
  };

  it("is said once a day, and at once for the next version", async () => {
    const dir = tempDir();
    writeUpdateCache(dir, { checkedAt: "2026-12-01T00:00:00Z", latestVersion: "0.2.0" });
    expect(await tell(dir, ls)).toEqual(["\nslate 0.2.0 is out (this is 0.1.0): slate upgrade"]);
    expect(await tell(dir, ls)).toEqual([]);
    expect(await tell(dir, ls, { now: Date.now() + DAY + 1 })).toHaveLength(1);
    writeUpdateCache(dir, { checkedAt: "2026-12-01T00:00:00Z", latestVersion: "0.3.0" });
    expect(await tell(dir, ls)).toHaveLength(1);
  });

  it("is not said to a program, when turned off, or when there is none", async () => {
    const dir = tempDir();
    expect(await tell(dir, ls)).toEqual([]);
    writeUpdateCache(dir, { checkedAt: "2026-12-01T00:00:00Z", latestVersion: "0.2.0" });
    expect(await tell(dir, ls, { tty: false })).toEqual([]);
    expect(await tell(dir, ls, { env: { SLATE_NO_UPDATE_CHECK: "1" } })).toEqual([]);
    writeFileSync(path.join(dir, "config.json"), '{"updateCheck": false}');
    expect(await tell(dir, ls)).toEqual([]);
    writeFileSync(path.join(dir, "config.json"), "{}");
    expect(await tell(dir, { name: "ls", json: true } as Command)).toEqual([]);
    expect(await tell(dir, { name: "mcp" })).toEqual([]);
    expect(await tell(dir, ls)).toHaveLength(1);
  });
});
