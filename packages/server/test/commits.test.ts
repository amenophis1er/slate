import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, clearGitCache, createServices } from "@slate/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";

// The test builds fixture repositories with the git binary; the server itself never spawns git.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ada Tester",
  GIT_AUTHOR_EMAIL: "ada@example.invalid",
  GIT_COMMITTER_NAME: "Ada Tester",
  GIT_COMMITTER_EMAIL: "ada@example.invalid",
};
let tick = 0;
function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
}
function commit(dir: string, message: string): string {
  tick++;
  writeFileSync(path.join(dir, "f.txt"), String(tick));
  git(dir, "add", "f.txt");
  const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message], { cwd: dir, env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  return git(dir, "rev-parse", "HEAD");
}

const cleanups: (() => unknown)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});
beforeEach(() => clearGitCache());

async function setup() {
  const store = Store.open({ memory: true });
  cleanups.push(() => store.close());
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-git-api-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "app");
  mkdirSync(repo);
  git(repo, "init", "-q");
  const app = createApp({ services: createServices(store), port: 4848, version: "1.0.0", uiDir: root });
  async function call(method: string, url: string, body?: unknown) {
    const res = await app.request(url, {
      method,
      headers: { host: "127.0.0.1:4848", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as any };
  }
  await call("POST", "/api/workspaces", { name: "ws", rootPath: root });
  const project = (await call("POST", "/api/projects", { name: "app", path: repo })).data;
  const item = (await call("POST", "/api/items", { projectId: project.id, title: "Ship it", status: "in_motion" })).data;
  return { call, root, repo, project, item };
}

describe("git commits over REST", () => {
  it("GET /items/:id resolves commit refs, with null for a sha the repository does not have", async () => {
    const { call, repo, project, item } = await setup();
    const sha = commit(repo, "feat: the subject line\n\nbody");
    await call("POST", `/api/items/${item.id}/refs`, { type: "commit", target: sha.slice(0, 8) });
    await call("POST", `/api/items/${item.id}/refs`, { type: "commit", target: "deadbeef" });
    const { data } = await call("GET", `/api/items/${item.id}`);
    const by = (t: string) => data.refs.find((r: { target: string }) => r.target === t);
    expect(by(sha.slice(0, 8)).commit).toEqual({ sha, shortSha: sha.slice(0, 7), subject: "feat: the subject line", author: "Ada Tester", date: expect.stringMatching(/^2026-01-01T00:00:\d\d\.000Z$/), projectId: project.id, projectName: "app", projectPath: repo });
    expect(by("deadbeef").commit).toBeNull();
    const patched = await call("PATCH", `/api/items/${item.id}`, { title: "Ship it now" });
    expect(patched.data.refs.find((r: { target: string }) => r.target === "deadbeef")).toHaveProperty("commit", null);
  });

  it("GET /items/:id/commits merges attached and discovered commits, newest first", async () => {
    const { call, repo, item } = await setup();
    const c1 = commit(repo, `fix: first\n\nslate: ${item.id}`);
    const c2 = commit(repo, "chore: by hand");
    const c3 = commit(repo, `feat: second ${item.id}`);
    await call("POST", `/api/items/${item.id}/refs`, { type: "commit", target: c2 });
    const res = await call("GET", `/api/items/${item.id}/commits`);
    expect(res.status).toBe(200);
    expect(res.data.map((c: { sha: string; source: string; subject: string }) => [c.sha, c.source, c.subject])).toEqual([
      [c3, "discovered", `feat: second ${item.id}`],
      [c2, "ref", "chore: by hand"],
      [c1, "discovered", "fix: first"],
    ]);
    // limit bounds the walk from HEAD; attached refs are always included.
    const limited = (await call("GET", `/api/items/${item.id}/commits?limit=1`)).data;
    expect(limited.map((c: { sha: string }) => c.sha)).toEqual([c3, c2]);
    expect((await call("GET", `/api/items/${item.id}/commits?limit=0`)).status).toBe(400);
    expect((await call("GET", "/api/items/nope/commits")).status).toBe(404);
  });

  it("GET /projects/:id/commits gives each item's commit count and the newest commits", async () => {
    const { call, repo, item } = await setup();
    const c1 = commit(repo, `fix: first\n\nslate: ${item.id}`);
    const c2 = commit(repo, `feat: second ${item.id}`);
    const res = await call("GET", `/api/projects/${item.projectId}/commits?recent=1`);
    expect(res.status).toBe(200);
    expect(res.data.items[item.id]).toMatchObject({ count: 2, last: { sha: c2 } });
    expect(res.data.recent.map((c: { sha: string; itemIds: string[] }) => [c.sha, c.itemIds])).toEqual([[c2, [item.id]]]);
    expect((await call("GET", `/api/projects/${item.projectId}/commits?limit=1`)).data.items[item.id].count).toBe(1);
    expect(c1).not.toBe(c2);
    expect((await call("GET", "/api/projects/nope/commits")).status).toBe(404);
  });

  it("POST /items/:id/move with commit finishes the item and attaches the commit", async () => {
    const { call, repo, item } = await setup();
    const sha = commit(repo, `feat: done ${item.id}`);
    const missing = await call("POST", `/api/items/${item.id}/move`, { status: "done", commit: "deadbeef" });
    expect(missing.status).toBe(400);
    expect(missing.data.error).toMatchObject({ code: "invalid_argument", message: expect.stringContaining("deadbeef was not found") });
    const notDone = await call("POST", `/api/items/${item.id}/move`, { status: "to_test", commit: sha });
    expect(notDone.status).toBe(400);
    const moved = await call("POST", `/api/items/${item.id}/move`, { status: "done", commit: sha.slice(0, 7) });
    expect(moved.status).toBe(200);
    expect(moved.data).toMatchObject({ status: "done", refs: [{ type: "commit", target: sha, commit: { subject: `feat: done ${item.id}` } }] });
    expect(moved.data.completedAt).not.toBeNull();
    const commits = (await call("GET", `/api/items/${item.id}/commits`)).data;
    expect(commits).toEqual([expect.objectContaining({ sha, source: "ref" })]);
  });

  it("reads sibling project repositories in the workspace", async () => {
    const { call, root, item } = await setup();
    const code = path.join(root, "code");
    mkdirSync(code);
    git(code, "init", "-q");
    const sibling = (await call("POST", "/api/projects", { name: "code", path: code })).data;
    const found = commit(code, `feat: shipped ${item.id}`);
    const listed = (await call("GET", `/api/items/${item.id}/commits`)).data;
    expect(listed).toEqual([expect.objectContaining({ sha: found, source: "discovered", projectId: sibling.id, projectName: "code", projectPath: code })]);
    const moved = await call("POST", `/api/items/${item.id}/move`, { status: "done", commit: found.slice(0, 7) });
    expect(moved.status).toBe(200);
    expect(moved.data.refs).toEqual([expect.objectContaining({ target: found, commit: expect.objectContaining({ projectName: "code" }) })]);
  });
});

describe("component touch map over REST", () => {
  const facts = {
    schema: 1,
    nodes: [
      { id: "package:@x/core", kind: "package", label: "@x/core", file: "packages/core/package.json", attrs: { dir: "packages/core" } },
      { id: "package:@x/ui", kind: "package", label: "@x/ui", file: "packages/ui/package.json", attrs: { dir: "packages/ui" } },
    ],
    edges: [],
  };
  function change(dir: string, message: string, files: string[]): void {
    tick++;
    for (const f of files) {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), String(tick));
    }
    git(dir, "add", "-A");
    const date = new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
    execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", message], {
      cwd: dir,
      env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  }

  it("GET /items/:id/components and GET /projects/:id/touch map commits to the model's packages", async () => {
    const { call, repo, project, item } = await setup();
    mkdirSync(path.join(repo, "docs/architecture"), { recursive: true });
    writeFileSync(path.join(repo, "docs/architecture/facts.json"), JSON.stringify(facts));
    change(repo, "chore: model", []);
    await call("PATCH", `/api/items/${item.id}`, { milestone: "Ship" });
    const other = (await call("POST", "/api/items", { projectId: project.id, title: "Other" })).data;
    change(repo, `feat: core ${item.id}`, ["packages/core/a.ts", "packages/core/b.ts", "packages/ui/c.tsx"]);
    change(repo, `feat: misc ${other.id}`, ["README.md", "packages/ui/c.tsx"]);

    const res = await call("GET", `/api/items/${item.id}/components`);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ itemId: item.id, model: "packages", commits: 1, truncated: false });
    expect(res.data.components.map((c: { id: string; files: number }) => [c.id, c.files])).toEqual([
      ["package:@x/core", 2],
      ["package:@x/ui", 1],
    ]);
    expect((await call("GET", "/api/items/nope/components")).status).toBe(404);

    const ship = await call("GET", `/api/projects/${project.id}/touch?milestone=Ship`);
    expect(ship.data).toMatchObject({ milestone: "Ship", all: false, items: 1, commits: 1 });
    const none = await call("GET", `/api/projects/${project.id}/touch?milestone=`);
    expect(none.data).toMatchObject({ milestone: null, all: false, items: 1 });
    expect(none.data.components.map((c: { id: string; items: number; files: number }) => [c.id, c.items, c.files])).toEqual([
      ["package:@x/ui", 1, 1],
      ["other", 1, 1],
    ]);
    const all = await call("GET", `/api/projects/${project.id}/touch`);
    expect(all.data).toMatchObject({ all: true, items: 2, commits: 2 });
    expect(all.data.components.find((c: { id: string }) => c.id === "package:@x/ui")).toMatchObject({ items: 2, files: 1, commits: 2 });
    expect((await call("GET", "/api/projects/nope/touch")).status).toBe(404);
  });
});
