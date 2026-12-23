import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
    expect(await call("GET", `/projects/${project.id}/architecture-status`)).toMatchObject({ components: "none", source: "repo", run: null });
  });
});

describe("slate's cached copy", () => {
  it("generates a TypeScript project's views into the cache on first open, follows HEAD, and generates on request", { timeout: 20_000 }, async () => {
    const home = temp();
    const root = temp();
    const dir = path.join(root, "app");
    mkdirSync(dir);
    git(dir, "init", "-q");
    const calls: { root: string; out?: string }[] = [];
    const run = async (r: string, out?: string): Promise<ArchRunResult> => {
      calls.push({ root: r, ...(out ? { out } : {}) });
      if (out) {
        mkdirSync(out, { recursive: true });
        writeFileSync(path.join(out, "system.md"), "# System view\n");
      }
      return { state: "generated", reason: null };
    };
    const port = 49000 + Math.floor(Math.random() * 1000);
    const server = await start({ home, port, version: "test", fetchLatest: null, archRunner: run, archPollMs: 100 });
    if (server.status !== "started") throw new Error("expected start");
    cleanups.push(() => server.close());
    const call = async (method: string, url: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, data: (await res.json()) as any };
    };
    await call("POST", "/workspaces", { name: "w", rootPath: root });
    const project = (await call("POST", "/projects", { name: "app", path: dir })).data;
    const cache = path.join(home, "arch", project.id);

    // Not TypeScript or JavaScript: nothing runs, and Generate says so.
    expect((await call("GET", `/projects/${project.id}/architecture`)).data).toEqual([]);
    expect((await call("GET", `/projects/${project.id}/architecture-status`)).data).toMatchObject({ source: "none", supported: false, running: false, run: null });
    expect((await call("POST", `/projects/${project.id}/architecture-generate`)).status).toBe(409);

    // A package.json: the first open generates into the cache, never the repository.
    writeFileSync(path.join(dir, "package.json"), "{}\n");
    git(dir, "add", "package.json");
    const head = commit(dir);
    expect((await call("GET", `/projects/${project.id}/architecture`)).data).toEqual([]);
    // The run is written down a moment before it counts as over.
    await expect.poll(async () => (await call("GET", `/projects/${project.id}/architecture-status`)).data, { timeout: 4000 }).toMatchObject({ running: false, run: { head } });
    expect(calls).toEqual([{ root: dir, out: cache }]);
    expect((await call("GET", `/projects/${project.id}/architecture-status`)).data).toMatchObject({ source: "cache", supported: true, running: false, run: { state: "generated", head } });
    expect((await call("GET", `/projects/${project.id}/architecture`)).data).toMatchObject([{ name: "system", title: "System view" }]);
    expect(git(dir, "status", "--porcelain")).toBe("");

    // HEAD moves: again; a request: again, for the same HEAD.
    const next = commit(dir);
    await expect.poll(async () => (await call("GET", `/projects/${project.id}/architecture-status`)).data.run?.head, { timeout: 4000 }).toBe(next);
    expect((await call("POST", `/projects/${project.id}/architecture-generate`)).status).toBe(202);
    await expect.poll(() => calls.length, { timeout: 4000 }).toBe(3);

    // Views in the repository win, and the cache no longer follows HEAD.
    mkdirSync(path.join(dir, "docs/architecture"), { recursive: true });
    writeFileSync(path.join(dir, "docs/architecture/packages.md"), "# Packages\n");
    git(dir, "add", "docs");
    expect((await call("GET", `/projects/${project.id}/architecture-status`)).data).toMatchObject({ source: "repo", run: null });
    expect((await call("GET", `/projects/${project.id}/architecture`)).data).toMatchObject([{ name: "packages" }]);
    commit(dir);
    await new Promise((r) => setTimeout(r, 400));
    expect(calls.length).toBe(3);

    // A deleted project's cache goes on the next poll.
    await call("DELETE", `/projects/${project.id}?confirm=true`);
    await expect.poll(() => existsSync(cache), { timeout: 4000 }).toBe(false);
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
