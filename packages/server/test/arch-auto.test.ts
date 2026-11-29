import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type ArchRunResult, Store, createServices } from "@slate/core";
import { afterEach, describe, expect, it } from "vitest";
import { archOutcome, cliArchRunner, createArchAuto, start } from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const temp = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-arch-auto-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.invalid", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@example.invalid" };
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let n = 0;
const commit = (dir: string) => {
  writeFileSync(path.join(dir, "file.txt"), `${++n}\n`);
  git(dir, "add", "file.txt");
  git(dir, "commit", "-q", "-m", `change ${n}`);
  return git(dir, "rev-parse", "HEAD");
};

function fixture() {
  const store = Store.open({ memory: true });
  cleanups.push(() => store.close());
  const services = createServices(store);
  const root = temp();
  services.workspaces.create({ name: "w", rootPath: root });
  const dir = path.join(root, "app");
  mkdirSync(dir);
  git(dir, "init", "-q");
  const project = services.projects.create({ name: "app", path: dir });
  return { services, project, dir };
}

/** A runner that records its calls and holds each until `release`. */
function fakeRunner(result: ArchRunResult = { state: "generated", reason: null }) {
  const calls: string[] = [];
  let active = 0;
  let maxActive = 0;
  const run = async (root: string) => {
    calls.push(root);
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 20));
    active--;
    return result;
  };
  return { run, calls, maxActive: () => maxActive };
}

describe("architecture views on HEAD changes", () => {
  it("runs once when turned on, once per HEAD change, and not when nothing changed", async () => {
    const { services, project, dir } = fixture();
    const first = commit(dir);
    const runner = fakeRunner();
    const auto = createArchAuto({ services, run: runner.run, pollMs: 60_000 });
    cleanups.push(() => auto.close());
    await auto.idle();
    expect(runner.calls).toEqual([]); // flag off: nothing

    services.projects.update({ id: project.id, archAuto: true });
    await auto.check();
    await auto.idle();
    expect(runner.calls).toEqual([dir]);
    expect(services.projects.get(project.id).archRun).toMatchObject({ state: "generated", head: first });

    await auto.check();
    await auto.check();
    await auto.idle();
    expect(runner.calls).toHaveLength(1); // same HEAD: nothing

    // Several commits between two checks: one run, for the last.
    commit(dir);
    const third = commit(dir);
    await Promise.all([auto.check(), auto.check()]);
    await auto.idle();
    expect(runner.calls).toHaveLength(2);
    expect(services.projects.get(project.id).archRun?.head).toBe(third);

    services.projects.update({ id: project.id, archAuto: false });
    commit(dir);
    await auto.check();
    await auto.idle();
    expect(runner.calls).toHaveLength(2); // flag off again: nothing
  });

  it("runs one project at a time", async () => {
    const { services, project, dir } = fixture();
    commit(dir);
    const other = path.join(path.dirname(dir), "other");
    mkdirSync(other);
    git(other, "init", "-q");
    commit(other);
    const second = services.projects.create({ name: "other", path: other });
    services.projects.update({ id: project.id, archAuto: true });
    services.projects.update({ id: second.id, archAuto: true });
    const runner = fakeRunner();
    const auto = createArchAuto({ services, run: runner.run, pollMs: 60_000 });
    cleanups.push(() => auto.close());
    await auto.check();
    await auto.idle();
    expect(runner.calls.sort()).toEqual([dir, other].sort());
    expect(runner.maxActive()).toBe(1);
  });

  it("records a skip when TypeScript 7 is missing, and does not retry it for the same HEAD", async () => {
    const { services, project, dir } = fixture();
    commit(dir);
    services.projects.update({ id: project.id, archAuto: true });
    const reason = "the architecture extractor needs TypeScript 7 or later (x: not installed); install it in the repository (npm i -D typescript@7)";
    const runner = fakeRunner({ state: "skipped", reason });
    const auto = createArchAuto({ services, run: runner.run, pollMs: 60_000 });
    cleanups.push(() => auto.close());
    await auto.check();
    await auto.idle();
    await auto.check();
    await auto.idle();
    expect(runner.calls).toHaveLength(1);
    expect(services.projects.get(project.id).archRun).toMatchObject({ state: "skipped", reason });
  });

  it("turning the flag on through the API runs it without waiting for the poll", async () => {
    const home = temp();
    const root = temp();
    const dir = path.join(root, "app");
    mkdirSync(dir);
    git(dir, "init", "-q");
    const head = commit(dir);
    const runner = fakeRunner();
    const port = 48000 + Math.floor(Math.random() * 1000);
    const server = await start({ home, port, version: "test", fetchLatest: null, archRunner: runner.run, archPollMs: 60_000 });
    if (server.status !== "started") throw new Error("expected start");
    cleanups.push(() => server.close());
    const call = async (method: string, url: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return res.json() as Promise<any>;
    };
    await call("POST", "/workspaces", { name: "w", rootPath: root });
    const project = await call("POST", "/projects", { name: "app", path: dir });
    expect(await call("PATCH", `/projects/${project.id}`, { archAuto: true })).toMatchObject({ archAuto: true, archRun: null });
    await expect.poll(async () => (await call("GET", `/projects/${project.id}`)).archRun?.head, { timeout: 4000 }).toBe(head);
    expect(runner.calls).toEqual([dir]);
    expect(await call("GET", `/projects/${project.id}/architecture-status`)).toEqual({ components: "none" });
  });
});

describe("the generator's outcome", () => {
  it("reads generated, skipped and failed from its output", () => {
    expect(archOutcome(0, "wrote docs/architecture/facts.json: 3 nodes\n", "")).toEqual({ state: "generated", reason: null });
    expect(archOutcome(1, "wrote docs/architecture/facts.json\n", "unresolved import x at a.ts:1\ndocs/architecture/components.json: stale\n")).toEqual({
      state: "generated",
      reason: "docs/architecture/components.json: stale",
    });
    expect(archOutcome(1, "", "the architecture extractor needs TypeScript 7 or later (…); install it\n")).toMatchObject({ state: "skipped" });
    expect(archOutcome(1, "", "boom\n")).toEqual({ state: "failed", reason: "boom" });
    expect(archOutcome(null, "", "", true, 5000)).toEqual({ state: "failed", reason: "timed out after 5s" });
  });

  it("spawns the command off the event loop and kills it at the timeout", async () => {
    const dir = temp();
    const script = path.join(dir, "arch.mjs");
    writeFileSync(script, "if (process.argv.includes('--root')) console.error('the architecture extractor needs TypeScript 7 or later'); process.exit(1);\n");
    expect(await cliArchRunner([process.execPath, script])(dir)).toMatchObject({ state: "skipped" });
    const slow = path.join(dir, "slow.mjs");
    writeFileSync(slow, "setTimeout(() => {}, 10_000);\n");
    expect(await cliArchRunner([process.execPath, slow], 200)(dir)).toEqual({ state: "failed", reason: "timed out after 200ms" });
  });
});
