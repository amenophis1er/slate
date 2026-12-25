import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restartService } from "../src/restart.js";
import { type UnitSpec, serviceFor } from "../src/service.js";
import { detectInstall } from "../src/upgrade.js";
import { fakeRunner, tempDir } from "./helpers.js";

/** A pnpm 11 global root after `pnpm add -g` by hand: the version before in one folder, the installed one in another. */
function pnpmInstall() {
  const dir = tempDir();
  const root = path.join(dir, "global", "v11");
  const version = (hash: string, v: string) => {
    const pkg = path.join(dir, "store", v, "node_modules", "slateboard");
    mkdirSync(path.join(pkg, "dist"), { recursive: true });
    writeFileSync(path.join(pkg, "dist", "bin.js"), "");
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ version: v }));
    const group = path.join(root, hash, "node_modules");
    mkdirSync(group, { recursive: true });
    symlinkSync(pkg, path.join(group, "slateboard"));
    return { bin: path.join(pkg, "dist", "bin.js"), entry: path.join(group, "slateboard", "dist", "bin.js") };
  };
  const before = version("1a", "0.4.6");
  const now = version("2b", "0.4.7");
  const { runner } = fakeRunner((cmd) => ({ stdout: cmd === "pnpm" ? root : path.join(dir, "npm") }));
  return { before, now, detect: (bin: string) => detectInstall(bin, runner) };
}

/** An installed service of `os`, whose init system only records what it is told. */
async function installed(os: "darwin" | "linux", over: Partial<UnitSpec>) {
  const userHome = tempDir();
  const home = path.join(userHome, "data");
  let loaded = false;
  const { runner, calls } = fakeRunner((_cmd, args) => {
    if (args[0] === "print") return loaded ? { stdout: "\tstate = running\n" } : { code: 113 };
    if (args[0] === "bootstrap") loaded = true;
    if (args[0] === "bootout") loaded = false;
    return args[1] === "is-active" ? { stdout: "active\n" } : undefined;
  });
  const service = serviceFor(os, { userHome, run: runner, uid: 501 })!;
  await service.install({ node: "/old/node", bin: "/old/bin.js", home, pathEnv: "/bin", logFile: path.join(home, "logs", "server.log"), ...over });
  calls.length = 0;
  return { service, calls, home };
}

describe("restarting the service", () => {
  const said: string[] = [];
  beforeEach(() => {
    said.length = 0;
    // Not the service's own data folder: the restart must not take it from here.
    process.env.SLATE_HOME = tempDir();
    for (const to of ["log", "error"] as const) vi.spyOn(console, to).mockImplementation((line: string) => void said.push(line));
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(["darwin", "linux"] as const)("runs the version installed by hand since, with the port and data folder it had (%s)", async (os) => {
    const { before, now, detect } = pnpmInstall();
    const { service, calls, home } = await installed(os, { bin: before.bin, port: 4900 });
    await restartService(service, now.bin, detect);
    expect(service.unit()).toEqual({ bin: now.entry, port: 4900, home });
    const unit = readFileSync(service.unitPath, "utf8");
    expect(unit).toContain(process.execPath);
    expect(unit).toContain(path.join(home, "logs", "server.log"));
    expect(calls.at(-1)).toMatch(os === "darwin" ? /^launchctl bootstrap / : /^systemctl --user enable --now /);
  });

  it("does so when the version before is gone, and adds no port the unit had not", async () => {
    const { now, detect } = pnpmInstall();
    const { service, home } = await installed("darwin", { bin: "/gone/dist/bin.js" });
    await restartService(service, now.bin, detect);
    expect(service.unit()).toEqual({ bin: now.entry, home });
  });

  it("leaves a unit that runs this program as it is, also through pnpm's link", async () => {
    const { now, detect } = pnpmInstall();
    const { service, calls } = await installed("darwin", { bin: now.entry });
    const unit = readFileSync(service.unitPath, "utf8");
    await restartService(service, now.bin, detect);
    expect(readFileSync(service.unitPath, "utf8")).toBe(unit);
    expect(calls.at(-1)).toBe("launchctl kickstart -k gui/501/com.slate.server");
    expect(said).toEqual([]);
  });

  it("never goes back to an older program", async () => {
    const { before, now, detect } = pnpmInstall();
    const { service, calls } = await installed("darwin", { bin: now.bin });
    const unit = readFileSync(service.unitPath, "utf8");
    await restartService(service, before.bin, detect);
    expect(readFileSync(service.unitPath, "utf8")).toBe(unit);
    expect(said.join()).toContain(`the service runs ${now.bin}, not this program`);
    expect(calls.at(-1)).toBe("launchctl kickstart -k gui/501/com.slate.server");
  });

  it("does not give the service to a checkout, linked into the global root or not, and says so", async () => {
    const { before } = pnpmInstall();
    const root = tempDir();
    const checkout = path.join(tempDir(), "packages", "cli");
    mkdirSync(path.join(checkout, "dist"), { recursive: true });
    writeFileSync(path.join(checkout, "dist", "bin.js"), "");
    writeFileSync(path.join(checkout, "package.json"), JSON.stringify({ version: "9.0.0" }));
    symlinkSync(checkout, path.join(root, "slateboard"));
    const detect = (bin: string) => detectInstall(bin, fakeRunner(() => ({ stdout: root })).runner);
    const { service } = await installed("darwin", { bin: before.bin });
    const unit = readFileSync(service.unitPath, "utf8");
    await restartService(service, path.join(checkout, "dist", "bin.js"), detect);
    expect(readFileSync(service.unitPath, "utf8")).toBe(unit);
    expect(said.join()).toContain("`slate service install`");
  });

  it("does not give the service to a program outside the global roots, such as npx's", async () => {
    const { before, detect } = pnpmInstall();
    const { service, calls } = await installed("darwin", { bin: before.bin });
    const unit = readFileSync(service.unitPath, "utf8");
    await restartService(service, path.join(tempDir(), "_npx", "node_modules", "slateboard", "dist", "bin.js"), detect);
    expect(readFileSync(service.unitPath, "utf8")).toBe(unit);
    expect(calls.at(-1)).toBe("launchctl kickstart -k gui/501/com.slate.server");
    expect(said.join()).toContain("`slate service install`");
  });
});
