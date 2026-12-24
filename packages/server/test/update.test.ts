import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, createServices } from "@slate/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Updater, claimUpdateRun, createApp, createUpdateChecker, newUpdateRun, readUpdateRun, updateCheckOff, writeUpdateCache, writeUpdateRun } from "../src/index.js";

let home: string;
let store: Store;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "slate-update-"));
  store = Store.open({ memory: true });
});
afterEach(() => {
  store.close();
  rmSync(home, { recursive: true, force: true });
});

const HOST = "127.0.0.1:4848";
const PAGE = { host: HOST, origin: `http://${HOST}` };

function appWith(updater: Partial<Updater> | null = {}, { latest = "1.1.0", off = false } = {}) {
  writeUpdateCache(home, { checkedAt: new Date().toISOString(), latestVersion: latest });
  const updates = createUpdateChecker({ home, version: "1.0.0", fetchLatest: off ? null : async () => latest });
  const launch = vi.fn(async (_id: string) => {});
  const app = createApp({ services: createServices(store), port: 4848, version: "1.0.0", updates, slateHome: home, updater: updater && { installed: () => "1.0.0", byHand: async () => null, launch, ...updater } });
  const get = async () => (await app.request("/api/update", { headers: { host: HOST } })).json();
  const post = (headers: Record<string, string> = PAGE) => app.request("/api/update", { method: "POST", headers });
  return { get, post, launch };
}

describe("an update from the page", () => {
  it("starts the program that does it, once", async () => {
    const { get, post, launch } = appWith();
    expect(await get()).toMatchObject({ version: "1.0.0", latestVersion: "1.1.0", updateAvailable: true, run: null });
    const [first, second] = await Promise.all([post(), post()]);
    expect([first.status, second.status].sort()).toEqual([202, 409]);
    const { run } = (await get()) as { run: { id: string } };
    expect(run).toMatchObject({ from: "1.0.0", to: "1.1.0", state: "running", pid: null });
    expect(launch.mock.calls).toEqual([[run.id]]);
    expect((await post()).status).toBe(409);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("is refused to anyone but slate's own page", async () => {
    const { get, post, launch } = appWith();
    // Another site, the page of a site or a frame (an opaque origin), another local server, and no page at all.
    for (const headers of [{ ...PAGE, origin: "https://evil.example" }, { ...PAGE, origin: "null" }, { ...PAGE, origin: "http://127.0.0.1:3000" }, { host: HOST }]) {
      expect((await post(headers)).status).toBe(403);
    }
    expect(launch).not.toHaveBeenCalled();
    expect(await get()).toMatchObject({ run: null });
  });

  it("gives the steps where slate cannot install itself", async () => {
    const { get, post, launch } = appWith({ byHand: async () => ["npm i -g slateboard@latest"] });
    expect(await (await post()).json()).toEqual({ started: false, steps: ["npm i -g slateboard@latest"] });
    expect(launch).not.toHaveBeenCalled();
    expect(await get()).toMatchObject({ run: null });
    expect(await (await appWith(null).post()).json()).toEqual({ started: false, steps: ["slate upgrade"] });
  });

  it("gives way to one begun in a terminal while it looked how slate was installed", async () => {
    const other = newUpdateRun("1.0.0", "1.1.0", process.pid);
    const { get, post, launch } = appWith({ byHand: async () => (claimUpdateRun(home, other), null) });
    expect((await post()).status).toBe(409);
    expect(launch).not.toHaveBeenCalled();
    expect(await get()).toMatchObject({ run: { id: other.id } });
  });

  it("is not started when it is installed already, and only not running", async () => {
    const { get, post, launch } = appWith({ installed: () => "1.1.0" });
    expect(await get()).toMatchObject({ version: "1.0.0", installed: "1.1.0" });
    expect((await post()).status).toBe(409);
    expect(launch).not.toHaveBeenCalled();
    // Left behind by an install that failed: it can be tried again.
    writeUpdateRun(home, { ...newUpdateRun("1.0.0", "1.1.0"), state: "failed", error: "EACCES" });
    expect(await get()).toMatchObject({ installed: "1.0.0", run: { state: "failed" } });
    expect((await post()).status).toBe(202);
  });

  it("is turned off and on in config.json at once", async () => {
    writeUpdateCache(home, { checkedAt: new Date().toISOString(), latestVersion: "1.1.0" });
    const checker = createUpdateChecker({ home, version: "1.0.0", fetchLatest: async () => "1.1.0", off: () => updateCheckOff(home, {}) });
    expect(checker.status().updateAvailable).toBe(true);
    writeFileSync(path.join(home, "config.json"), '{"updateCheck": false}');
    expect(checker.status()).toEqual({ latestVersion: null, updateAvailable: false });
  });

  it("says when it could not be started, and can be tried again", async () => {
    const launch = vi.fn().mockRejectedValueOnce(new Error("no systemd-run")).mockResolvedValue(undefined);
    const { get, post } = appWith({ launch });
    await post();
    expect(await get()).toMatchObject({ version: "1.0.0", run: { state: "failed", error: "The update could not be started: no systemd-run" } });
    expect((await post()).status).toBe(202);
    expect(await get()).toMatchObject({ run: { state: "running", error: null } });
  });

  it("installs nothing when nothing is newer, or when the check is off", async () => {
    expect((await appWith({}, { latest: "1.0.0" }).post()).status).toBe(409);
    const off = appWith({}, { off: true });
    expect(await off.get()).toMatchObject({ latestVersion: null, updateAvailable: false });
    expect((await off.post()).status).toBe(409);
    expect(off.launch).not.toHaveBeenCalled();
  });
});

describe("the last update", () => {
  it("is one at a time, whoever asks, also where slate never ran", () => {
    const dir = path.join(home, "new");
    const [first, second] = [newUpdateRun("1.0.0", "1.1.0", process.pid), newUpdateRun("1.0.0", "1.1.0", process.pid)];
    expect(claimUpdateRun(dir, first)).toBe(true);
    expect(claimUpdateRun(dir, second)).toBe(false);
    expect(claimUpdateRun(dir, first)).toBe(true);
    writeUpdateRun(dir, { ...first, state: "done" });
    // A lock left behind by one that was killed.
    const lock = path.join(dir, "update-run.json.lock");
    writeFileSync(lock, "");
    utimesSync(lock, new Date(0), new Date(0));
    expect(claimUpdateRun(dir, second)).toBe(true);
    expect(readUpdateRun(dir)).toEqual(second);
  });

  it("has failed once its process is gone, or never began", () => {
    const run = newUpdateRun("1.0.0", "1.1.0", process.pid);
    writeUpdateRun(home, run);
    expect(readUpdateRun(home)).toEqual(run);
    // The same number, long after: another process.
    expect(readUpdateRun(home, Date.now() + 60 * 60_000)).toMatchObject({ state: "failed" });
    writeUpdateRun(home, { ...run, pid: 2 ** 22 + 1 });
    expect(readUpdateRun(home)).toMatchObject({ state: "failed", error: "The update stopped before it was finished." });
    writeUpdateRun(home, { ...run, pid: null });
    expect(readUpdateRun(home)).toMatchObject({ state: "running" });
    expect(readUpdateRun(home, Date.now() + 60_000)).toMatchObject({ state: "failed" });
    writeUpdateRun(home, { ...run, pid: null, state: "done" });
    expect(readUpdateRun(home, Date.now() + 60_000)).toMatchObject({ state: "done" });
  });

  it("is none when its file cannot be read", () => {
    expect(readUpdateRun(home)).toBeNull();
    writeFileSync(path.join(home, "update-run.json"), "{");
    expect(readUpdateRun(home)).toBeNull();
  });
});
