import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store, createServices, loadMigrations } from "@slate/core";

const LATEST = loadMigrations().at(-1)!.version;
import { start } from "@slate/server";
import { describe, expect, it } from "vitest";
import { type Check, type DoctorContext, doctor, formatCheck } from "../src/doctor.js";
import { health } from "../src/local.js";
import { serviceFor } from "../src/service.js";
import { renderPlist } from "../src/launchd.js";
import { cleanups, fakeRunner, freePort, tempDir } from "./helpers.js";

function ctx(over: Partial<DoctorContext> & { home: string }): DoctorContext {
  return {
    port: 1,
    service: null,
    bin: "/nowhere/bin.js",
    expectedSchema: LATEST,
    health,
    projects: async () => [],
    portFree: async () => true,
    ...over,
  };
}

const levels = (checks: Check[]) => Object.fromEntries(checks.filter((c) => c.name !== "project").map((c) => [c.name, c.level]));

describe("doctor", () => {
  it("is all ok for a fresh home without a server", async () => {
    const home = tempDir();
    const checks = await doctor(ctx({ home }));
    expect(levels(checks)).toEqual({ lock: "ok", port: "ok", db: "warn", service: "ok" });
    expect(checks.find((c) => c.name === "db")!.detail).toMatch(/no database .* yet/);
  });

  it("reads the database read-only when no server runs: schema and missing project paths", async () => {
    const home = tempDir();
    const root = tempDir();
    mkdirSync(path.join(root, "gone"));
    mkdirSync(path.join(root, "here"));
    const store = Store.open({ home });
    const services = createServices(store);
    const ws = services.workspaces.create({ name: "w", rootPath: root });
    services.projects.create({ workspaceId: ws.id, name: "gone", path: path.join(root, "gone") });
    services.projects.create({ workspaceId: ws.id, name: "here", path: path.join(root, "here") });
    // Without a repository there is no path to miss, even with slate's folder for it gone.
    rmSync(services.projects.create({ workspaceId: ws.id, name: "Trip" }).path, { recursive: true });
    store.close();
    rmSync(path.join(root, "gone"), { recursive: true });

    const checks = await doctor(ctx({ home }));
    expect(levels(checks)).toMatchObject({ db: "ok", schema: "ok" });
    expect(checks.filter((c) => c.name === "project")).toEqual([{ level: "warn", name: "project", detail: `gone: ${path.join(root, "gone")} does not exist; if it moved, run \`slate project path GN\` in its new folder` }]);

    expect(levels(await doctor(ctx({ home, expectedSchema: LATEST + 1 }))).schema).toBe("warn");
    const tooNew = await doctor(ctx({ home, expectedSchema: 0 }));
    expect(tooNew.find((c) => c.name === "schema")).toMatchObject({ level: "fail", detail: expect.stringMatching(/newer than this slate/) });
  });

  it("fails on an unreadable database and a busy port", async () => {
    const home = tempDir();
    writeFileSync(path.join(home, "slate.db"), "this is not sqlite at all, not even close".repeat(50));
    const checks = await doctor(ctx({ home, portFree: async () => false }));
    expect(levels(checks)).toMatchObject({ db: "fail", port: "fail" });
    expect(checks.find((c) => c.name === "port")!.detail).toMatch(/in use by another process/);
  });

  it("warns on stale and unreadable locks, fails on a live pid that does not answer", async () => {
    const home = tempDir();
    const lock = path.join(home, "server.lock");
    writeFileSync(lock, "garbage");
    expect(levels(await doctor(ctx({ home }))).lock).toBe("warn");
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 7, port: 4848 }));
    expect((await doctor(ctx({ home }))).find((c) => c.name === "lock")!.detail).toMatch(/stale lock/);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, port: await freePort() }));
    expect(levels(await doctor(ctx({ home })))).toMatchObject({ lock: "fail", port: "fail" });
  });

  it("uses the API when a server runs", async () => {
    const home = tempDir();
    const port = await freePort();
    const server = await start({ home, port, version: "test" });
    if (server.status !== "started") throw new Error("expected start");
    cleanups.push(() => server.close());
    const checks = await doctor(ctx({ home, projects: async () => [
      { name: "p", key: "PX", path: "/definitely/missing" },
      { name: "q", key: "QX", path: "/gone/q", workspace: { name: "old", rootPath: "/gone" } },
    ] }));
    expect(levels(checks)).toEqual({ lock: "ok", port: "ok", db: "ok", schema: "ok", service: "ok" });
    expect(checks.find((c) => c.name === "project")!.detail).toBe("p: /definitely/missing does not exist; if it moved, run `slate project path PX` in its new folder");
    expect(checks.filter((c) => c.name === "project")[1]!.detail).toBe(
      'q: /gone/q does not exist; its workspace\'s folder /gone is gone too; if it moved, run `slate ws path "old"` in its new folder',
    );
    expect(formatCheck(checks[0]!)).toBe(`ok    lock      held by pid ${process.pid} on port ${port}`);
  });

  it("checks that the service unit runs this binary", async () => {
    const home = tempDir();
    const userHome = tempDir();
    const bin = path.join(tempDir(), "bin.js");
    writeFileSync(bin, "");
    const service = serviceFor("darwin", { userHome, run: fakeRunner().runner, uid: 501 })!;
    const write = (unitBin: string) => {
      mkdirSync(path.dirname(service.unitPath), { recursive: true });
      writeFileSync(service.unitPath, renderPlist({ node: "/node", bin: unitBin, home, pathEnv: "/bin", logFile: "/log" }));
    };
    const serviceCheck = async () => (await doctor(ctx({ home, service, bin }))).find((c) => c.name === "service")!;
    expect(await serviceCheck()).toMatchObject({ level: "ok", detail: "not installed" });
    write(bin);
    expect(await serviceCheck()).toMatchObject({ level: "ok", detail: expect.stringMatching(/runs this binary/) });
    const other = path.join(tempDir(), "bin.js");
    writeFileSync(other, "");
    write(other);
    expect(await serviceCheck()).toMatchObject({ level: "warn", detail: expect.stringMatching(/not this binary/) });
    write("/gone/bin.js");
    expect(await serviceCheck()).toMatchObject({ level: "fail", detail: expect.stringMatching(/does not exist/) });
    writeFileSync(service.unitPath, "nonsense");
    expect((await serviceCheck()).level).toBe("fail");
  });

  it("never writes to the database it inspects", async () => {
    const home = tempDir();
    Store.open({ home }).close();
    const before = new DatabaseSync(path.join(home, "slate.db"), { readOnly: true });
    const pages = (before.prepare("PRAGMA data_version").get() as { data_version: number }).data_version;
    await doctor(ctx({ home }));
    expect((before.prepare("PRAGMA data_version").get() as { data_version: number }).data_version).toBe(pages);
    before.close();
  });
});
