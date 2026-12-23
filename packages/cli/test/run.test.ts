import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run } from "../src/run.js";
import { tempDir } from "./helpers.js";

// Each test starts several programs, slowly on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

/** A program that starts another, which holds its output open and does not listen to SIGTERM; both write their pids. */
function family() {
  const dir = tempDir();
  const file = path.join(dir, "parent.cjs");
  const write = (name: string) => `require("node:fs").writeFileSync(${JSON.stringify(dir)} + "/${name}", String(process.pid));`;
  const child = `process.on("SIGTERM", () => {}); ${write("child")} setInterval(() => {}, 1000);`;
  writeFileSync(file, `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "inherit" }); ${write("parent")} setInterval(() => {}, 1000);`);
  const pid = (name: string) => Number(readFileSync(path.join(dir, name), "utf8"));
  const started = () => vi.waitFor(() => expect(["parent", "child"].every((n) => existsSync(path.join(dir, n)) && pid(n) > 0)).toBe(true), { timeout: 10_000 });
  const gone = () =>
    vi.waitFor(() => {
      for (const name of ["parent", "child"]) expect(() => process.kill(pid(name), 0)).toThrow();
    });
  return { file, started, gone };
}

describe("running a program", () => {
  it("stops everything it started when it takes too long, and says so", async () => {
    const f = family();
    const going = run(process.execPath, [f.file], { timeout: 3000 });
    await f.started();
    expect(await going).toMatchObject({ code: 1, stderr: "timed out after 3 seconds" });
    await f.gone();
  });

  it("stops everything it started when told to", async () => {
    const f = family();
    const stop = new AbortController();
    const going = run(process.execPath, [f.file], { signal: stop.signal });
    await f.started();
    stop.abort();
    expect(await going).toMatchObject({ code: 1, stderr: "stopped" });
    await f.gone();
    expect(await run(process.execPath, [f.file], { signal: stop.signal })).toMatchObject({ stderr: "stopped" });
  });

  it("answers for a program that is not there", async () => {
    expect((await run("/nowhere/x", [], { timeout: 1000 })).code).toBe(127);
  });
});
