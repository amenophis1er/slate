import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, createServices } from "@slate/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/index.js";

const HOST = "127.0.0.1:4848";
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-api-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function repo(root: string, name: string): string {
  const dir = path.join(root, name);
  mkdirSync(path.join(dir, ".git"), { recursive: true });
  return dir;
}

function setup(uiDir?: string) {
  const store = Store.open({ memory: true });
  cleanups.push(() => store.close());
  const services = createServices(store, { projectsRoot: path.join(tempDir(), "projects") });
  const app = createApp({ services, port: 4848, version: "1.0.0", uiDir: uiDir ?? tempDir() });
  async function call(method: string, url: string, body?: unknown) {
    const res = await app.request(url, {
      method,
      headers: { host: HOST, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const type = res.headers.get("content-type") ?? "";
    const data: any = type.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data, type };
  }
  return { app, services, call };
}

type Api = ReturnType<typeof setup>;

async function seed(api: Api) {
  const root = tempDir();
  const alpha = repo(root, "alpha");
  const beta = repo(root, "beta");
  writeFileSync(path.join(alpha, "PLAN.md"), "# Plan\n");
  const ws = (await api.call("POST", "/api/workspaces", { name: "personal", rootPath: root })).data;
  const a = (await api.call("POST", "/api/projects", { name: "alpha", path: alpha })).data;
  const b = (await api.call("POST", "/api/projects", { workspaceId: ws.id, name: "beta", path: beta })).data;
  return { root, alpha, beta, ws, a, b };
}

describe("pinned projects", () => {
  it("are pinned, placed, listed and unpinned", async () => {
    const api = setup();
    const { a, b } = await seed(api);
    expect(a.pinned).toBeNull();
    expect((await api.call("PATCH", `/api/projects/${a.key}`, { pinned: true })).data.pinned).toBe(1);
    expect((await api.call("PATCH", `/api/projects/${b.id}`, { pinned: 1 })).data.pinned).toBe(1);
    const pinned = async (value = "true") => (await api.call("GET", `/api/projects?pinned=${value}`)).data.map((p: { name: string }) => p.name);
    expect(await pinned()).toEqual(["beta", "alpha"]);
    expect((await api.call("GET", "/api/overview")).data.workspaces[0].projects.map((p: { pinned: number; openIssues: number }) => [p.pinned, p.openIssues])).toEqual([[2, 0], [1, 0]]);
    expect((await api.call("PATCH", `/api/projects/${b.id}`, { pinned: false })).data.pinned).toBeNull();
    expect([await pinned(), await pinned("false")]).toEqual([["alpha"], ["beta"]]);
    expect((await api.call("PATCH", `/api/projects/${b.id}`, { pinned: 0 })).status).toBe(400);
    expect((await api.call("GET", "/api/projects?pinned=yes")).status).toBe(400);
    // Out of the archive and at a place, in one request.
    await api.call("PATCH", `/api/projects/${b.id}`, { archived: true });
    expect((await api.call("PATCH", `/api/projects/${b.id}`, { archived: false, pinned: 1 })).data).toMatchObject({ archived: false, pinned: 1 });
    expect(await pinned()).toEqual(["beta", "alpha"]);
  });
});

describe("errors", () => {
  it("maps core error codes to HTTP statuses with the error shape", async () => {
    const api = setup();
    const missing = await api.call("GET", "/api/items/nope");
    expect(missing.status).toBe(404);
    expect(missing.data).toEqual({ error: { code: "not_found", message: "item nope not found", data: { id: "nope" } } });

    const invalid = await api.call("POST", "/api/workspaces", { name: "" });
    expect(invalid.status).toBe(400);
    expect(invalid.data.error.code).toBe("invalid_argument");

    const notJson = await api.call("POST", "/api/workspaces", "{nope");
    expect(notJson.status).toBe(400);
    expect(notJson.data.error).toMatchObject({ code: "invalid_argument", message: "request body must be JSON" });

    const route = await api.call("GET", "/api/nothing/here");
    expect(route.status).toBe(404);
    expect(route.data.error.code).toBe("not_found");
  });

  it("applies host and origin checks to the API", async () => {
    const api = setup();
    const res = await api.app.request("/api/workspaces", { headers: { host: HOST, origin: "http://evil.com" } });
    expect(res.status).toBe(403);
    const rebound = await api.app.request("/api/workspaces", { headers: { host: "evil.com:4848" } });
    expect(rebound.status).toBe(403);
  });
});

describe("overview", () => {
  it("returns every workspace with its projects, counts by kind, blocked and next", async () => {
    const api = setup();
    const { ws, a, b } = await seed(api);
    const other = tempDir();
    const ws2 = (await api.call("POST", "/api/workspaces", { name: "work", rootPath: other })).data;
    const blocker = (await api.call("POST", "/api/items", { projectId: a.id, title: "blocker", status: "in_motion" })).data;
    await api.call("POST", "/api/items", { projectId: a.id, title: "waits", status: "to_test", blockedBy: [blocker.id] });
    await api.call("POST", "/api/items", { projectId: a.id, title: "shipped", status: "done" });
    await api.call("PATCH", `/api/projects/${b.id}`, { archived: true });

    const res = await api.call("GET", "/api/overview");
    expect(res.status).toBe(200);
    expect(res.data.workspaces.map((w: any) => w.id)).toEqual([ws.id, ws2.id]);
    const [alpha, beta] = res.data.workspaces[0].projects;
    expect(alpha).toMatchObject({ id: a.id, counts: { backlog: 0, active: 1, review: 1, done: 1 }, blocked: 1, next: { id: blocker.id, title: "blocker" } });
    expect(beta).toMatchObject({ id: b.id, archived: true, next: null });
    expect(res.data.workspaces[1].projects).toEqual([]);
  });
});

describe("workspaces", () => {
  it("creates, lists, gets, renames, scans, exports and deletes", async () => {
    const api = setup();
    const { ws, root } = await seed(api);
    expect(ws).toMatchObject({ name: "personal", rootPath: root });

    const list = await api.call("GET", "/api/workspaces");
    expect(list.data).toEqual([expect.objectContaining({ id: ws.id, projectCount: 2 })]);
    expect((await api.call("GET", `/api/workspaces/${ws.id}`)).data.name).toBe("personal");

    const renamed = await api.call("PATCH", `/api/workspaces/${ws.id}`, { name: "home" });
    expect(renamed.data.name).toBe("home");
    expect((await api.call("PATCH", `/api/workspaces/${ws.id}`, { root: "/x" })).status).toBe(400);

    repo(root, "gamma");
    const scan = await api.call("POST", `/api/workspaces/${ws.id}/scan`);
    expect(scan.data.map((c: { name: string; registered: boolean }) => [c.name, c.registered])).toEqual([
      ["alpha", true],
      ["beta", true],
      ["gamma", false],
    ]);

    const md = await api.call("GET", `/api/workspaces/${ws.id}/export.md`);
    expect(md.type).toContain("text/markdown");
    expect(md.data).toContain("alpha");

    expect((await api.call("DELETE", `/api/workspaces/${ws.id}`)).data).toEqual({ ok: true });
    expect((await api.call("GET", `/api/workspaces/${ws.id}`)).status).toBe(404);
  });

  it("replaces workspace statuses and answers 409 status_in_use without a remap", async () => {
    const api = setup();
    const { ws, a } = await seed(api);
    const before = (await api.call("GET", `/api/workspaces/${ws.id}/statuses`)).data;
    expect(before.map((s: { key: string }) => s.key)).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
    await api.call("POST", "/api/items", { projectId: a.id, title: "x", status: "planned" });

    const next = before.filter((s: { key: string }) => s.key !== "planned");
    const refused = await api.call("PUT", `/api/workspaces/${ws.id}/statuses`, { statuses: next });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toMatchObject({ code: "status_in_use", data: { stranded: [{ key: "planned", count: 1 }] } });

    const ok = await api.call("PUT", `/api/workspaces/${ws.id}/statuses`, { statuses: next, remap: { planned: "backlog" } });
    expect(ok.status).toBe(200);
    expect(ok.data).toHaveLength(4);
  });
});

describe("projects", () => {
  it("lists, gets, updates milestones and archive state, and deletes", async () => {
    const api = setup();
    const { ws, a, b } = await seed(api);
    expect((await api.call("GET", `/api/projects?workspaceId=${ws.id}`)).data.map((p: { name: string }) => p.name)).toEqual(["alpha", "beta"]);

    const detail = (await api.call("GET", `/api/projects/${a.id}`)).data;
    expect(detail).toMatchObject({ name: "alpha", inheritsStatuses: true });
    expect(detail.statuses).toHaveLength(5);

    // A moved repository: the path changes; a field PATCH does not know is refused, not dropped.
    const moved = path.join(path.dirname(a.path), "moved", "alpha");
    mkdirSync(path.join(moved, ".git"), { recursive: true });
    expect((await api.call("PATCH", `/api/projects/${a.id}`, { path: moved })).data.path).toBe(realpathSync(moved));
    const unknown = await api.call("PATCH", `/api/projects/${a.id}`, { folder: "/x" });
    expect(unknown.status).toBe(400);
    expect(unknown.data.error.code).toBe("invalid_argument");

    const updated = await api.call("PATCH", `/api/projects/${a.id}`, { description: "first", milestones: ["v1", "v2"], archived: true });
    expect(updated.data).toMatchObject({ description: "first", milestones: ["v1", "v2"], archived: true });
    expect((await api.call("GET", `/api/projects?workspaceId=${ws.id}`)).data).toHaveLength(1);
    expect((await api.call("GET", `/api/projects?workspaceId=${ws.id}&includeArchived=true`)).data).toHaveLength(2);

    await api.call("POST", "/api/items", { projectId: a.id, title: "x", milestone: "v1" });
    const inUse = await api.call("PATCH", `/api/projects/${a.id}`, { milestones: ["v2"] });
    expect(inUse.status).toBe(409);
    expect(inUse.data.error.code).toBe("milestone_in_use");

    const md = await api.call("GET", `/api/projects/${a.id}/export.md`);
    expect(md.data).toContain("# alpha");

    const edited = md.data.replace("## Planned\n", "## Planned\n\n- [ ] From the file\n");
    const dry = await api.call("POST", `/api/projects/${a.id}/import`, { markdown: edited, dryRun: true });
    expect(dry.data).toMatchObject({ dryRun: true, created: [{ title: "From the file" }] });
    expect((await api.call("GET", `/api/items?projectId=${a.id}`)).data).toHaveLength(1);
    const applied = await api.call("POST", `/api/projects/${a.id}/import`, { markdown: edited });
    expect(applied.data).toMatchObject({ dryRun: false, created: [{ title: "From the file" }] });
    expect((await api.call("GET", `/api/items?projectId=${a.id}`)).data).toHaveLength(2);
    const malformed = await api.call("POST", `/api/projects/${a.id}/import`, { markdown: "no frontmatter" });
    expect(malformed.status).toBe(400);
    expect(malformed.data.error.message).toMatch(/^line 1:/);

    expect((await api.call("DELETE", `/api/projects/${b.id}`)).data).toEqual({ ok: true });
    expect((await api.call("GET", `/api/projects/${b.id}`)).status).toBe(404);
  });

  it("creates one without a path, attaches a repository later and says when slate's folder stays", async () => {
    const api = setup();
    const { root, ws } = await seed(api);
    const made = await api.call("POST", "/api/projects", { workspaceId: ws.id, name: "Trip" });
    expect(made).toMatchObject({ status: 201, data: { name: "Trip", noRepository: true, missing: false } });
    const trip = made.data;
    expect(await api.call("POST", "/api/projects", { workspaceId: ws.id, name: "trip" })).toMatchObject({ status: 409, data: { error: { code: "conflict", message: expect.stringContaining(trip.key) } } });
    expect((await api.call("GET", `/api/projects/${trip.key}/architecture-status`)).data).toMatchObject({ supported: false, source: "none" });
    expect((await api.call("GET", `/api/projects/${trip.key}/commits`)).data).toEqual({ items: {}, recent: [] });
    writeFileSync(path.join(trip.path, "tickets.txt"), "x");
    const moved = await api.call("PATCH", `/api/projects/${trip.key}`, { path: repo(root, "trip"), archived: false });
    expect(moved.data).toMatchObject({ id: trip.id, noRepository: false, path: path.join(root, "trip"), keptFolder: trip.path });
    expect(readFileSync(path.join(trip.path, "tickets.txt"), "utf8")).toBe("x");

    const other = (await api.call("POST", "/api/projects", { workspaceId: ws.id, name: "Hiring" })).data;
    writeFileSync(path.join(other.path, "cv.txt"), "x");
    expect((await api.call("DELETE", `/api/projects/${other.id}`)).data).toEqual({ ok: true, keptFolder: other.path });
  });

  it("serves the board, statuses override and next", async () => {
    const api = setup();
    const { a } = await seed(api);
    const first = (await api.call("POST", "/api/items", { projectId: a.id, title: "first", status: "in_motion" })).data;
    const second = (await api.call("POST", "/api/items", { projectId: a.id, title: "second", status: "in_motion" })).data;
    await api.call("POST", `/api/items/${second.id}/links`, { toId: first.id, kind: "blocks" });
    await api.call("POST", "/api/items", { projectId: a.id, title: "finished", status: "done" });

    const board = (await api.call("GET", `/api/projects/${a.id}/board`)).data;
    const motion = board.columns.find((c: { key: string }) => c.key === "in_motion");
    expect(motion.items.map((i: { title: string; blocked: boolean }) => [i.title, i.blocked])).toEqual([
      ["first", true],
      ["second", false],
    ]);
    expect(motion.items[0].blockedBy).toEqual([{ id: second.id, title: "second" }]);
    expect(motion.items[1].blockedBy).toEqual([]);
    const done = board.columns.find((c: { key: string }) => c.key === "done");
    expect(done).toMatchObject({ count: 1, items: [] });
    const withDone = (await api.call("GET", `/api/projects/${a.id}/board?includeDone=true`)).data;
    expect(withDone.columns.at(-1).items).toHaveLength(1);

    const next = (await api.call("GET", `/api/projects/${a.id}/next`)).data;
    expect(next).toMatchObject({ item: { id: second.id }, skippedBlocked: 1 });
    await api.call("POST", "/api/items", { projectId: a.id, title: "phase", status: "planned", milestone: "v1" });
    expect((await api.call("GET", `/api/projects/${a.id}/next?milestone=v1`)).data).toMatchObject({ item: { title: "phase" }, skippedBlocked: 0 });
    expect((await api.call("GET", `/api/projects/${a.id}/next?milestone=`)).data).toMatchObject({ item: { id: second.id }, skippedBlocked: 1 });
    const unknown = await api.call("GET", `/api/projects/${a.id}/next?milestone=nope`);
    expect(unknown).toMatchObject({ status: 200, data: { item: null, skippedBlocked: 0 } });

    const own = [
      { key: "todo", label: "To do", kind: "backlog", isDefault: true },
      { key: "doing", label: "Doing", kind: "active" },
      { key: "done", label: "Done", kind: "done" },
    ];
    const set = await api.call("PUT", `/api/projects/${a.id}/statuses`, { statuses: own, remap: { in_motion: "doing", planned: "todo" } });
    expect(set.data.map((s: { key: string }) => s.key)).toEqual(["todo", "doing", "done"]);
    expect((await api.call("GET", `/api/projects/${a.id}/statuses`)).data).toHaveLength(3);
    const inherit = await api.call("PUT", `/api/projects/${a.id}/statuses`, { statuses: [], remap: { todo: "backlog", doing: "in_motion" } });
    expect(inherit.data).toHaveLength(5);
  });

  it("resolves context from cwd, with 404 no_project and no_context", async () => {
    const api = setup();
    const { alpha, root, a } = await seed(api);
    const found = await api.call("GET", `/api/context?cwd=${encodeURIComponent(path.join(alpha, "src"))}`);
    expect(found.status).toBe(200);
    expect(found.data.project.id).toBe(a.id);

    mkdirSync(path.join(root, "loose"));
    const noProject = await api.call("GET", `/api/context?cwd=${encodeURIComponent(path.join(root, "loose"))}`);
    expect(noProject.status).toBe(404);
    expect(noProject.data.error.code).toBe("no_project");

    const noContext = await api.call("GET", `/api/context?cwd=${encodeURIComponent(tmpdir())}`);
    expect(noContext.status).toBe(404);
    expect(noContext.data.error.code).toBe("no_context");

    expect((await api.call("GET", "/api/context")).status).toBe(400);
  });
});

describe("items", () => {
  let api: Api;
  let ctx: Awaited<ReturnType<typeof seed>>;
  beforeEach(async () => {
    api = setup();
    ctx = await seed(api);
  });

  it("creates one or many, lists with filters, gets, updates and deletes", async () => {
    const one = await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "Ordering", milestone: "v1", tags: ["core"], priority: 3 });
    expect(one.status).toBe(201);
    expect(one.data).toMatchObject({ title: "Ordering", status: "backlog", revision: 1, refs: [], blocked: false });

    const many = await api.call("POST", "/api/items", { projectId: ctx.a.id, items: [{ title: "b" }, { title: "a", position: "top" }] });
    expect(many.data.map((i: { title: string }) => i.title)).toEqual(["b", "a"]);
    const backlog = (await api.call("GET", `/api/projects/${ctx.a.id}/board`)).data.columns[0];
    expect(backlog.items.map((i: { title: string }) => i.title)).toEqual(["a", "Ordering", "b"]);

    expect((await api.call("GET", `/api/items?projectId=${ctx.a.id}&q=ORDER`)).data).toHaveLength(1);
    expect((await api.call("GET", `/api/items?workspaceId=${ctx.ws.id}&tag=core`)).data).toHaveLength(1);
    expect((await api.call("GET", `/api/items?projectId=${ctx.a.id}&limit=2`)).data).toHaveLength(2);
    expect((await api.call("GET", `/api/items?projectId=${ctx.a.id}&limit=0`)).status).toBe(400);

    const patched = await api.call("PATCH", `/api/items/${one.data.id}`, { details: "body", milestone: null, expectedRevision: 1 });
    expect(patched.data).toMatchObject({ details: "body", milestone: null, revision: 2 });

    expect((await api.call("DELETE", `/api/items/${one.data.id}`)).data).toEqual({ ok: true });
    expect((await api.call("GET", `/api/items/${one.data.id}`)).status).toBe(404);
  });

  it("says how far a checklist is, and warns when a move to done leaves points", async () => {
    const api = setup();
    const { a } = await seed(api);
    const add = async (details?: string) => (await api.call("POST", "/api/items", { projectId: a.id, title: "Ship", details })).data;
    const move = async (id: string, status: string) => (await api.call("POST", `/api/items/${id}/move`, { status })).data;
    const item = await add("- [x] Tests\n- [ ] Docs\n- [ ] Shown");
    expect(item.checklist).toEqual({ done: 1, total: 3 });
    const none = await add("Costs [ ] nothing");
    expect(none).not.toHaveProperty("checklist");
    const cards = (await api.call("GET", `/api/projects/${a.id}/board`)).data.columns.flatMap((c: any) => c.items);
    expect(cards.find((c: any) => c.id === item.id).checklist).toEqual({ done: 1, total: 3 });
    expect(cards.find((c: any) => c.id === none.id)).not.toHaveProperty("checklist");
    expect(await move(item.id, "in_motion")).not.toHaveProperty("warning");
    expect(await move(item.id, "done")).toMatchObject({ status: "done", warning: "2 of its 3 checklist points are not ticked" });
    // Said once, to who moved it.
    expect((await api.call("GET", `/api/items/${item.id}`)).data).not.toHaveProperty("warning");
    expect(await move(none.id, "done")).not.toHaveProperty("warning");
    const ready = await add("- [x] Tests");
    expect(await move(ready.id, "done")).not.toHaveProperty("warning");
  });

  it("reads an item's checklist and ticks one point, keeping an edit made just before", async () => {
    const api = setup();
    const { a } = await seed(api);
    const { data: item } = await api.call("POST", "/api/items", { projectId: a.id, title: "Ship", details: "- [ ] Tests\n- [ ] Docs" });
    const at = `/api/items/${item.id}/checklist`;
    expect((await api.call("GET", at)).data).toMatchObject({ revision: 1, done: 0, total: 2, points: [{ text: "Tests", under: [], done: false }, { text: "Docs" }] });
    await api.call("PATCH", `/api/items/${item.id}`, { details: "Edited.\n\n- [ ] New\n- [ ] Tests\n- [ ] Docs" });
    expect(await api.call("POST", at, { text: "Tests" })).toMatchObject({ status: 200, data: { revision: 3, done: 1, total: 3 } });
    expect((await api.call("GET", `/api/items/${item.id}`)).data.details).toBe("Edited.\n\n- [ ] New\n- [x] Tests\n- [ ] Docs");
    // Ticked already: nothing changes.
    expect((await api.call("POST", at, { text: "Tests" })).data.revision).toBe(3);
    expect((await api.call("POST", at, { text: "Tests", done: false })).data).toMatchObject({ revision: 4, done: 0 });
    expect(await api.call("POST", at, { text: "Gone" })).toMatchObject({ status: 404, data: { error: { code: "not_found" } } });
    await api.call("PATCH", `/api/items/${item.id}`, { details: "- [ ] a\n- [ ] a" });
    expect(await api.call("POST", at, { text: "a" })).toMatchObject({ status: 400, data: { error: { message: expect.stringContaining("2 points say") } } });
    expect((await api.call("POST", at, {})).status).toBe(400);
  });

  it("answers a stale expectedRevision with 409 conflict carrying the current item", async () => {
    const item = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x" })).data;
    await api.call("PATCH", `/api/items/${item.id}`, { title: "y" });
    const stale = await api.call("PATCH", `/api/items/${item.id}`, { title: "z", expectedRevision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.data.error).toMatchObject({ code: "conflict", data: { item: { title: "y", revision: 2 } } });
    const staleMove = await api.call("POST", `/api/items/${item.id}/move`, { status: "done", expectedRevision: 1 });
    expect(staleMove.status).toBe(409);
  });

  it("moves with status and placement, and rejects bad anchors", async () => {
    const x = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x", status: "planned" })).data;
    const y = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "y", status: "planned" })).data;
    const z = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "z" })).data;

    const moved = await api.call("POST", `/api/items/${z.id}/move`, { status: "planned", before: x.id, expectedRevision: 1 });
    expect(moved.data).toMatchObject({ status: "planned", revision: 2 });
    const planned = (await api.call("GET", `/api/projects/${ctx.a.id}/board`)).data.columns[1];
    expect(planned.items.map((i: { title: string }) => i.title)).toEqual(["z", "x", "y"]);

    const done = await api.call("POST", `/api/items/${y.id}/move`, { status: "done" });
    expect(done.data.completedAt).not.toBeNull();

    const twoPlacements = await api.call("POST", `/api/items/${x.id}/move`, { position: "top", after: z.id });
    expect(twoPlacements.status).toBe(400);
    const badAnchor = await api.call("POST", `/api/items/${x.id}/move`, { status: "backlog", after: z.id });
    expect(badAnchor.status).toBe(400);
    expect(badAnchor.data.error.code).toBe("invalid_anchor");
  });

  it("creates items next to one named by key or number", async () => {
    const x = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x" })).data;
    expect((await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "y", before: x.key })).status).toBe(201);
    const many = await api.call("POST", "/api/items", { projectId: ctx.a.id, items: [{ title: "z", after: x.key }, { title: "w", placement: { before: x.key.split("-")[1] } }] });
    expect(many.status).toBe(201);
    const { columns } = (await api.call("GET", `/api/projects/${ctx.a.id}/board`)).data;
    expect(columns[0].items.map((i: { title: string }) => i.title)).toEqual(["y", "w", "x", "z"]);
  });

  it("adds, reads and removes refs under their item", async () => {
    const item = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x" })).data;
    const other = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "y" })).data;
    const ref = await api.call("POST", `/api/items/${item.id}/refs`, { type: "file", target: "PLAN.md", label: "plan" });
    expect(ref.status).toBe(201);
    expect(ref.data).toMatchObject({ type: "file", target: "PLAN.md", label: "plan" });

    const content = await api.call("GET", `/api/items/${item.id}/refs/${ref.data.id}/content`);
    expect(content.data).toMatchObject({ state: "ok", content: "# Plan\n" });
    expect((await api.call("GET", `/api/items/${other.id}/refs/${ref.data.id}/content`)).status).toBe(404);

    const url = (await api.call("POST", `/api/items/${item.id}/refs`, { type: "url", target: "https://example.com" })).data;
    expect((await api.call("GET", `/api/items/${item.id}/refs/${url.id}/content`)).status).toBe(400);
    const escape = await api.call("POST", `/api/items/${item.id}/refs`, { type: "file", target: "../beta/x" });
    expect(escape.status).toBe(400);
    expect(escape.data.error.code).toBe("sandbox");

    expect((await api.call("DELETE", `/api/items/${other.id}/refs/${ref.data.id}`)).status).toBe(404);
    expect((await api.call("DELETE", `/api/items/${item.id}/refs/${ref.data.id}`)).data).toEqual({ ok: true });
    expect((await api.call("GET", `/api/items/${item.id}`)).data.refs).toHaveLength(1);
  });

  it("reads only a file ref's line range, or the whole file with ?full=true", async () => {
    writeFileSync(path.join(ctx.a.path, "src.ts"), "one\ntwo\nthree\nfour\n");
    const item = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x" })).data;
    const ref = await api.call("POST", `/api/items/${item.id}/refs`, { type: "file", target: "./src.ts#L2-L3" });
    expect(ref.data.target).toBe("src.ts#L2-3");
    const route = `/api/items/${item.id}/refs/${ref.data.id}/content`;
    expect((await api.call("GET", route)).data).toMatchObject({ state: "ok", content: "two\nthree\n", lines: { start: 2, end: 3, total: 4 } });
    expect((await api.call("GET", `${route}?full=true`)).data).toMatchObject({ content: "one\ntwo\nthree\nfour\n", lines: { start: 2, end: 3, total: 4 } });
    const bad = await api.call("POST", `/api/items/${item.id}/refs`, { type: "file", target: "src.ts#L3-2" });
    expect(bad.status).toBe(400);
    expect(bad.data.error.code).toBe("invalid_argument");
  });

  it("scans TODO comments and adds them once as backlog items", async () => {
    writeFileSync(path.join(ctx.a.path, ".gitignore"), "out/\n");
    mkdirSync(path.join(ctx.a.path, "out"));
    writeFileSync(path.join(ctx.a.path, "out", "x.js"), "// TODO: built\n");
    writeFileSync(path.join(ctx.a.path, "main.go"), "package main\n\n// TODO: handle signals\n");
    const route = `/api/projects/${ctx.a.id}/scan-todos`;
    const listed = await api.call("POST", route);
    expect(listed.status).toBe(200);
    expect(listed.data).toMatchObject({ created: 0, truncated: false, todos: [{ path: "main.go", line: 3, kind: "TODO", text: "handle signals", target: "main.go#L3", item: null }] });
    const added = await api.call("POST", route, { add: true });
    expect(added.data).toMatchObject({ created: 1, todos: [{ created: true, item: { title: "handle signals", status: "backlog" } }] });
    const again = await api.call("POST", route, { add: true });
    expect(again.data).toMatchObject({ created: 0, todos: [{ created: false, item: { id: added.data.todos[0].item.id } }] });
    expect((await api.call("GET", `/api/items/${added.data.todos[0].item.id}`)).data.refs).toEqual([expect.objectContaining({ type: "file", target: "main.go#L3" })]);
    expect((await api.call("POST", "/api/projects/nope/scan-todos")).status).toBe(404);
  });

  it("links across projects, refuses cycles with 409 and unlinks", async () => {
    const x = (await api.call("POST", "/api/items", { projectId: ctx.a.id, title: "x" })).data;
    const y = (await api.call("POST", "/api/items", { projectId: ctx.b.id, title: "y" })).data;
    const link = await api.call("POST", `/api/items/${x.id}/links`, { toId: y.id, kind: "blocks" });
    expect(link.status).toBe(201);
    expect(link.data).toMatchObject({ fromId: x.id, toId: y.id, kind: "blocks" });
    expect((await api.call("GET", `/api/items/${y.id}`)).data).toMatchObject({ blocked: true, links: { blockedBy: [{ id: x.id }] } });

    const cycle = await api.call("POST", `/api/items/${y.id}/links`, { toId: x.id, kind: "blocks" });
    expect(cycle.status).toBe(409);
    expect(cycle.data.error.code).toBe("link_cycle");

    await api.call("POST", `/api/items/${y.id}/links`, { toId: x.id, kind: "relates" });
    expect((await api.call("GET", `/api/items/${x.id}`)).data.links.relates).toHaveLength(1);
    expect((await api.call("DELETE", `/api/items/${x.id}/links/${y.id}/relates`)).data).toEqual({ ok: true });
    expect((await api.call("DELETE", `/api/items/${x.id}/links/${y.id}/blocks`)).data).toEqual({ ok: true });
    expect((await api.call("DELETE", `/api/items/${x.id}/links/${y.id}/blocks`)).status).toBe(404);
    expect((await api.call("GET", `/api/items/${y.id}`)).data.blocked).toBe(false);
  });
});

describe("events", () => {
  async function open(api: Api, url: string) {
    const controller = new AbortController();
    const res = await api.app.request(url, { headers: { host: HOST }, signal: controller.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    async function next(): Promise<{ event: string; data: { type: string; projectId?: string; id: string } }> {
      for (;;) {
        const end = buffer.indexOf("\n\n");
        if (end >= 0) {
          const chunk = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (chunk.startsWith(":")) continue;
          const event = /^event: (.*)$/m.exec(chunk)![1]!;
          const data = JSON.parse(/^data: (.*)$/m.exec(chunk)![1]!);
          return { event, data };
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        buffer += decoder.decode(value);
      }
    }
    cleanups.push(() => reader.cancel());
    return { res, next, close: () => reader.cancel() };
  }

  it("streams after-commit events for a project as event/data lines", async () => {
    const api = setup();
    const { a, b } = await seed(api);
    const stream = await open(api, `/api/events?projectId=${a.id}`);
    expect(stream.res.headers.get("content-type")).toBe("text/event-stream");

    await api.call("POST", "/api/items", { projectId: b.id, title: "elsewhere" });
    const item = (await api.call("POST", "/api/items", { projectId: a.id, title: "here" })).data;
    await api.call("POST", `/api/items/${item.id}/move`, { status: "in_motion" });

    const created = await stream.next();
    expect(created).toMatchObject({ event: "item.created", data: { type: "item.created", projectId: a.id, id: item.id } });
    const moved = await stream.next();
    expect(moved).toMatchObject({ event: "item.moved", data: { id: item.id, revision: 2 } });
  });

  it("includes workspace-wide status changes on a project stream, filters by workspace, and stops on disconnect", async () => {
    const api = setup();
    const { ws, a } = await seed(api);
    const project = await open(api, `/events?projectId=${a.id}`);
    const workspace = await open(api, `/api/events?workspaceId=${ws.id}`);
    const statuses = (await api.call("GET", `/api/workspaces/${ws.id}/statuses`)).data;
    await api.call("PUT", `/api/workspaces/${ws.id}/statuses`, { statuses: statuses.map((s: { label: string }) => ({ ...s, label: `${s.label}!` })) });
    expect((await project.next()).event).toBe("statuses.changed");
    expect((await workspace.next()).event).toBe("statuses.changed");

    const listeners = () => (api.services.events as unknown as { listeners: Set<unknown> }).listeners.size;
    expect(listeners()).toBe(2);
    await project.close();
    await workspace.close();
    await new Promise((r) => setTimeout(r, 10));
    expect(listeners()).toBe(0);
  });

  it("answers an unknown project with 404 before streaming", async () => {
    const api = setup();
    expect((await api.call("GET", "/api/events?projectId=nope")).status).toBe(404);
  });
});

describe("static UI", () => {
  it("serves built files, falls back to index.html for client routes, and leaves API paths alone", async () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>slate</title>");
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "assets", "app.js"), "console.log(1)");
    const api = setup(dir);

    const js = await api.call("GET", "/assets/app.js");
    expect(js.status).toBe(200);
    expect(js.type).toContain("javascript");
    const route = await api.call("GET", "/some/client/route?view=roadmap");
    expect(route.status).toBe(200);
    expect(route.data).toContain("<title>slate</title>");
    expect((await api.call("GET", "/")).data).toContain("<title>slate</title>");
    expect((await api.call("GET", "/api/unknown")).data.error.code).toBe("not_found");
    expect((await api.call("GET", "/mcp")).status).toBe(405);

    const foreign = await api.app.request("/", { headers: { host: "evil.com" } });
    expect(foreign.status).toBe(403);
  });

  it("says how to build when the UI is missing", async () => {
    const api = setup(path.join(tempDir(), "missing"));
    const res = await api.call("GET", "/");
    expect(res.status).toBe(503);
    expect(res.data).toContain("pnpm -r build");
  });
});

describe("artifacts", () => {
  it("are created, edited, listed by project or item, read at a revision, restored and deleted; the user is the author here", async () => {
    const api = setup();
    const { a } = await seed(api);
    const item = (await api.call("POST", "/api/items", { projectId: a.id, title: "Plan" })).data;
    const made = await api.call("POST", `/api/projects/${a.id}/artifacts`, { itemId: item.id, title: "Plan", content: "one", author: "agent" });
    expect(made.status).toBe(201);
    expect(made.data).toMatchObject({ projectId: a.id, kind: "markdown", revision: 1, author: "agent", item: { id: item.id } });
    const id = made.data.id;

    const edited = await api.call("PATCH", `/api/artifacts/${id}`, { content: "two", expectedRevision: 1 });
    expect(edited.data).toMatchObject({ content: "two", revision: 2, author: "user" });
    const stale = await api.call("PATCH", `/api/artifacts/${id}`, { content: "three", expectedRevision: 1 });
    expect(stale.status).toBe(409);
    expect(stale.data.error.data.artifact).toMatchObject({ revision: 2, content: "two" });

    expect((await api.call("GET", `/api/projects/${a.id}/artifacts`)).data).toMatchObject([{ id, title: "Plan", revision: 2, size: 3 }]);
    expect((await api.call("GET", `/api/projects/${a.id}/artifacts?itemId=${item.id}`)).data).toHaveLength(1);
    expect((await api.call("GET", `/api/artifacts/${id}?revision=1`)).data).toMatchObject({ content: "one", revision: 1, author: "agent" });
    expect((await api.call("GET", `/api/artifacts/${id}/revisions`)).data.map((r: { revision: number }) => r.revision)).toEqual([2, 1]);
    expect((await api.call("POST", `/api/artifacts/${id}/restore`, { revision: 1 })).data).toMatchObject({ content: "one", revision: 3, author: "user" });

    const big = await api.call("PATCH", `/api/artifacts/${id}`, { content: "x".repeat(1024 * 1024 + 1) });
    expect(big.status).toBe(400);
    expect((await api.call("DELETE", `/api/artifacts/${id}`)).data).toEqual({ ok: true });
    expect((await api.call("GET", `/api/artifacts/${id}`)).status).toBe(404);
  });
});

describe("a project named by its key", () => {
  it("gets the same answer as by its id on every project route", async () => {
    const api = setup();
    const { a } = await seed(api);
    const item = (await api.call("POST", "/api/items", { projectId: a.id, title: "On the board", status: "in_motion" })).data;
    await api.call("POST", `/api/projects/${a.id}/artifacts`, { title: "Plan", content: "x" });
    const key = a.key.toLowerCase();
    for (const route of ["", "/board", "/board?includeDone=true", "/next", "/artifacts", "/statuses", "/export.md", "/commits", "/roadmap-file", "/architecture-status"]) {
      const byId = await api.call("GET", `/api/projects/${a.id}${route}`);
      const byKey = await api.call("GET", `/api/projects/${key}${route}`);
      expect(byKey.status, route).toBe(byId.status);
      expect(byKey.data, route).toEqual(byId.data);
    }
    expect((await api.call("GET", `/api/projects/${key}/board`)).data.columns.flatMap((c: { items: { id: string }[] }) => c.items.map((i) => i.id))).toContain(item.id);
    // Written by key, too.
    expect((await api.call("PATCH", `/api/projects/${key}`, { description: "By key" })).data.description).toBe("By key");
    expect((await api.call("POST", `/api/projects/${key}/artifacts`, { title: "Second", content: "y" })).data.projectId).toBe(a.id);
    expect((await api.call("GET", "/api/projects/ZZZ/board")).status).toBe(404);
  });
});


describe("design fonts", () => {
  it("inline a frame's Google Fonts for a PNG, the latin subsets only, when the project loads from CDNs", async () => {
    const api = setup();
    const { a } = await seed(api);
    const home = tempDir();
    const before = process.env.SLATE_HOME;
    process.env.SLATE_HOME = home;
    cleanups.push(() => (before === undefined ? delete process.env.SLATE_HOME : (process.env.SLATE_HOME = before)));
    const css = "/* cyrillic */\n@font-face { font-family: 'Fraunces'; src: url(https://fonts.gstatic.com/s/fraunces/cyr.woff2) format('woff2'); }\n/* latin */\n@font-face { font-family: 'Fraunces'; src: url(https://fonts.gstatic.com/s/fraunces/lat.woff2) format('woff2'); }";
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(String(url));
      return String(url).includes("googleapis") ? new Response(css) : new Response(new Uint8Array([1, 2, 3]));
    });
    cleanups.push(() => vi.unstubAllGlobals());
    const design = api.services.artifacts.create({ projectId: a.id, kind: "design", title: "Marks", content: JSON.stringify({ frames: [{ name: "Seal", content: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"/>' }] }) });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><style>@import url('https://fonts.googleapis.com/css2?family=Fraunces:wght@600&amp;display=swap');</style><text font-family="Fraunces, serif">A</text></svg>`;
    // Off: as it was, and nothing fetched.
    expect((await api.call("POST", `/api/artifacts/${design.key}/fonts`, { svg })).data.svg).toBe(svg);
    expect(fetched).toEqual([]);
    api.services.projects.update({ id: a.id, artifactCdns: true });
    const out = (await api.call("POST", `/api/artifacts/${design.key}/fonts`, { svg })).data.svg as string;
    expect(out).not.toContain("@import");
    expect(out).toContain("url(data:font/woff2;base64,AQID)");
    expect(out).not.toContain("cyr.woff2");
    expect(fetched).toEqual(["https://fonts.googleapis.com/css2?family=Fraunces:wght@600&display=swap", "https://fonts.gstatic.com/s/fraunces/lat.woff2"]);
  });
});

describe("downloads", () => {
  it("give each kind as one file to hand on: a design or a sheet as a page, the others as they are", async () => {
    const api = setup();
    const { a } = await seed(api);
    const get = async (key: string, query = "") => {
      const res = await api.app.request(`/api/artifacts/${key}/download${query}`, { headers: { host: HOST } });
      return { status: res.status, name: res.headers.get("content-disposition"), type: res.headers.get("content-type"), body: await res.text() };
    };
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect fill="red" width="200" height="100"/></svg>';
    const design = api.services.artifacts.create({
      projectId: a.id,
      kind: "design",
      title: "Ember marks",
      content: JSON.stringify({ note: "Two & a half ideas", frames: [{ name: "Seal", content: svg, note: "Round" }, { name: "Hero", kind: "html", content: "<h1>Hi</h1>", width: 1440, height: 900, section: "Pages" }] }),
    });
    const board = await get(design.key!);
    expect(board).toMatchObject({ status: 200, name: 'attachment; filename="ember-marks.html"', type: "text/html; charset=utf-8" });
    expect(board.body).toContain("<title>Ember marks</title>");
    expect(board.body).toContain("Two &amp; a half ideas");
    expect(board.body).toContain("<h2>Pages</h2>");
    // Each frame in a frame of its own, its markup escaped into srcdoc.
    expect(board.body.match(/<iframe /g)).toHaveLength(2);
    expect(board.body).toContain('srcdoc="&lt;style&gt;');
    expect(board.body).toContain("&lt;h1&gt;Hi&lt;/h1&gt;");

    const sheet = api.services.artifacts.create({ projectId: a.id, kind: "sheet", title: "Carriers", content: JSON.stringify({ columns: ["Carrier", { name: "Price", type: "number" }, { name: "Tracked", type: "checkbox" }], rows: [["<DHL>", 9.4, true]] }) });
    const table = await get(sheet.key!);
    expect(table.name).toBe('attachment; filename="carriers.html"');
    expect(table.body).toContain('<td class="text">&lt;DHL&gt;</td><td class="number">9.4</td><td class="checkbox">✓</td>');

    const doc = api.services.artifacts.create({ projectId: a.id, title: "Launch plan", content: "# One" });
    api.services.artifacts.update({ id: doc.id, content: "# Two", author: "agent" });
    expect(await get(doc.key!)).toMatchObject({ name: 'attachment; filename="launch-plan.md"', body: "# Two" });
    expect((await get(doc.key!, "?revision=1")).body).toBe("# One");
  });
});

describe("artifact guides", () => {
  it("say how to write each kind, as text", async () => {
    const api = setup();
    const res = await api.app.request("/api/artifact-guides/sheet", { headers: { host: HOST } });
    expect([res.status, res.headers.get("content-type")]).toEqual([200, "text/markdown; charset=utf-8"]);
    expect(await res.text()).toContain("remove_rows");
    expect((await api.call("GET", "/api/artifact-guides/toString")).data.error).toMatchObject({ code: "not_found", message: expect.stringContaining("there are markdown, ") });
  });
});

describe("statistics", () => {
  it("are given for a project, a workspace or all of them", async () => {
    const api = setup();
    const { a } = await seed(api);
    const one = (await api.call("GET", `/api/projects/${a.key}/stats`)).data;
    expect(one).toMatchObject({ staleDays: 14, projects: [], stays: expect.any(Array) });
    const all = (await api.call("GET", "/api/stats")).data;
    expect(all.projects.map((p: { id: string }) => p.id)).toContain(a.id);
    expect((await api.call("GET", `/api/stats?workspaceId=${a.workspaceId}`)).data.projects.length).toBeGreaterThan(0);
    expect((await api.call("GET", "/api/stats?workspaceId=nope")).status).toBe(404);
    expect((await api.call("GET", "/api/projects/ZZZZ/stats")).status).toBe(404);
  });
});

describe("design kits", () => {
  it("zip each frame as SVG and PNG at 1x and 2x, an HTML frame as its page, in a folder per section", async () => {
    const api = setup();
    const { a } = await seed(api);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect fill="red" width="64" height="32"/></svg>';
    const design = api.services.artifacts.create({
      projectId: a.id,
      kind: "design",
      title: "Ember marks",
      content: JSON.stringify({
        frames: [
          { name: "Seal", content: svg, width: 64, height: 32, chosen: true },
          { name: "Seal", content: svg, width: 64, height: 32 },
          { name: "Hero page", kind: "html", content: "<h1>Hi</h1>", width: 1440, height: 900, section: "Pages" },
        ],
      }),
    });
    const unzip = async (query = "") => {
      const res = await api.app.request(`/api/artifacts/${design.key}/kit${query}`, { headers: { host: HOST } });
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="ember-marks-kit.zip"');
      const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-kit-")));
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
      writeFileSync(path.join(dir, "kit.zip"), Buffer.from(await res.arrayBuffer()));
      execFileSync("unzip", ["-q", "kit.zip", "-d", "out"], { cwd: dir, stdio: "pipe" });
      const list = execFileSync("find", [".", "-type", "f"], { cwd: path.join(dir, "out") }).toString().trim().split("\n").map((f) => f.slice(2)).sort();
      return { dir: path.join(dir, "out"), list };
    };
    const all = await unzip();
    expect(all.list).toEqual(["index.html", "pages/hero-page.html", "seal-2.png", "seal-2.svg", "seal-2@2x.png", "seal.png", "seal.svg", "seal@2x.png"]);
    const png = readFileSync(path.join(all.dir, "seal@2x.png"));
    expect(png.readUInt32BE(16)).toBe(128); // width in the IHDR
    expect(readFileSync(path.join(all.dir, "seal.png")).readUInt32BE(16)).toBe(64);
    expect(readFileSync(path.join(all.dir, "pages/hero-page.html"), "utf8")).toBe("<h1>Hi</h1>");

    expect((await unzip("?frames=chosen")).list).toEqual(["index.html", "seal.png", "seal.svg", "seal@2x.png"]);
    // One section alone is not a folder.
    api.services.artifacts.update({
      id: design.id,
      author: "agent",
      content: JSON.stringify({ frames: [{ name: "Seal", content: svg, width: 64, height: 32 }, { name: "Hero page", kind: "html", content: "<h1>Hi</h1>", width: 1440, height: 900, section: "Pages", chosen: true }] }),
    });
    expect((await unzip("?frames=chosen")).list).toEqual(["hero-page.html", "index.html"]);

    const doc = api.services.artifacts.create({ projectId: a.id, title: "Plan", content: "# One" });
    expect((await api.app.request(`/api/artifacts/${doc.key}/kit`, { headers: { host: HOST } })).status).toBe(400);
  });
});

describe("sites", () => {
  it("download as a zip of their files, which unzip as they were", async () => {
    const api = setup();
    const { a } = await seed(api);
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
    const page = "<h1>Kit</h1>".repeat(50);
    const site = api.services.artifacts.create({ projectId: a.id, kind: "site", title: "NextLead logo kit", content: JSON.stringify({ files: { "index.html": page, "png/mark.png": `data:image/png;base64,${bytes.toString("base64")}`, "svg/mark.svg": "<svg/>" } }) });
    const res = await api.app.request(`/api/artifacts/${site.key}/zip`, { headers: { host: HOST } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="nextlead-logo-kit.zip"');
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-zip-")));
    try {
      writeFileSync(path.join(dir, "kit.zip"), Buffer.from(await res.arrayBuffer()));
      execFileSync("unzip", ["-q", "kit.zip", "-d", "out"], { cwd: dir, stdio: "pipe" });
      expect(readFileSync(path.join(dir, "out/index.html"), "utf8")).toBe(page);
      expect(readFileSync(path.join(dir, "out/png/mark.png"))).toEqual(bytes);
      expect(readFileSync(path.join(dir, "out/svg/mark.svg"), "utf8")).toBe("<svg/>");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const doc = api.services.artifacts.create({ projectId: a.id, title: "Notes", content: "x" });
    expect((await api.app.request(`/api/artifacts/${doc.key}/zip`, { headers: { host: HOST } })).status).toBe(400);
    // A page in the site may start a download of its own.
    expect((await api.app.request(`/sites/${site.key}/`, { headers: { host: HOST } })).headers.get("content-security-policy")).toContain("sandbox allow-scripts allow-downloads");
  });

  it("an artifact's kind changes over REST, and an earlier revision is still served as what it was", async () => {
    const api = setup();
    const { a } = await seed(api);
    const site = api.services.artifacts.create({ projectId: a.id, kind: "site", title: "App", content: JSON.stringify({ files: { "index.html": "<h1>site</h1>" } }) });
    const get = (url: string) => api.app.request(url, { headers: { host: HOST } });
    expect((await api.call("PATCH", `/api/artifacts/${site.key}`, { kind: "html" })).status).toBe(400);
    const changed = await api.call("PATCH", `/api/artifacts/${site.key}`, { kind: "html", content: "<h1>page</h1>" });
    expect(changed.data).toMatchObject({ kind: "html", key: site.key, revision: 2, author: "user" });
    expect((await api.call("GET", `/api/artifacts/${site.key}?revision=1`)).data.kind).toBe("site");
    expect((await api.call("GET", `/api/artifacts/${site.key}/revisions`)).data.map((r: { kind: string }) => r.kind)).toEqual(["html", "site"]);
    expect((await get(`/pages/${site.key}`)).status).toBe(200);
    expect((await get(`/sites/${site.key}/`)).status).toBe(404);
    expect((await get(`/sites/${site.key}@1/`)).status).toBe(200);
    expect((await get(`/api/artifacts/${site.key}/zip`)).status).toBe(400);
    expect((await get(`/api/artifacts/${site.key}/zip?revision=1`)).headers.get("content-type")).toBe("application/zip");
    expect((await api.call("POST", `/api/artifacts/${site.key}/restore`, { revision: 1 })).data).toMatchObject({ kind: "site", revision: 3 });
  });

  it("serve a site's files in a sandbox of their own, readable only by the site", async () => {
    const api = setup();
    const { a } = await seed(api);
    const png = `data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}`;
    const site = api.services.artifacts.create({ projectId: a.id, kind: "site", title: "App", content: JSON.stringify({ files: { "index.html": "<script type=module src='./app.js'></script>", "app.js": "go()", "logo.png": png } }) });
    const get = (url: string, headers: Record<string, string> = {}) => api.app.request(url, { headers: { host: HOST, ...headers } });

    const page = await get(`/sites/${site.key}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const csp = page.headers.get("content-security-policy")!;
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain(`script-src 'unsafe-inline' http://${HOST}/sites/${site.key}/`);
    expect(csp).toContain(`connect-src http://${HOST}/sites/${site.key}/`);
    expect(csp).not.toMatch(/'self'|\*|jsdelivr/);
    // The page's own opaque origin may load its module script.
    const script = await get(`/sites/${site.key}/app.js`, { origin: "null" });
    expect(script.status).toBe(200);
    expect(script.headers.get("access-control-allow-origin")).toBe("*");
    expect(await script.text()).toBe("go()");
    const logo = await get(`/sites/${site.key}/logo.png`);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await logo.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await get(`/sites/${site.key}/app/route`)).status).toBe(200);
    expect((await get(`/sites/${site.key}/missing.css`)).status).toBe(404);
    expect((await get(`/sites/${site.key}`)).status).toBe(301);

    // An opaque origin may not touch the API, nor write to a site.
    expect((await get("/api/workspaces", { origin: "null" })).status).toBe(403);
    expect((await api.app.request(`/sites/${site.key}/`, { method: "POST", headers: { host: HOST, origin: "null" } })).status).toBe(403);

    // An earlier revision; the project's CDNs.
    api.services.artifacts.update({ id: site.id, ops: [{ op: "put_file", path: "app.js", content: "two()" }] });
    expect(await (await get(`/sites/${site.key}@1/app.js`)).text()).toBe("go()");
    expect(await (await get(`/sites/${site.key}/app.js`)).text()).toBe("two()");
    api.services.projects.update({ id: a.id, artifactCdns: true });
    expect((await get(`/sites/${site.key}/`)).headers.get("content-security-policy")).toContain("https://cdn.jsdelivr.net");
    // Not a site.
    const doc = api.services.artifacts.create({ projectId: a.id, title: "Doc", content: "# x" });
    expect((await get(`/sites/${doc.key}/`)).status).toBe(404);
  });
});

describe("moves", () => {
  it("reads an item's and a project's, each with who made it when that is known", async () => {
    const api = setup();
    const { a, b } = await seed(api);
    const page = (method: string, url: string, body: unknown) =>
      api.app.request(url, { method, headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const item = await (await page("POST", "/api/items", { projectId: a.id, title: "one" })).json() as { id: string };
    await api.call("POST", "/api/items", { projectId: b.id, title: "other" });
    const mcp = await api.app.request("/mcp", {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "move_item", arguments: { item_id: item.id, status: "in_motion" } } }),
    });
    expect(mcp.status).toBe(200);
    await api.call("POST", `/api/items/${item.id}/move`, { status: "to_test" });
    await page("PUT", `/api/projects/${a.id}/statuses`, {
      statuses: [{ key: "todo", label: "Todo", kind: "backlog", isDefault: true }, { key: "done", label: "Done", kind: "done" }],
      remap: { to_test: "done" },
    });

    const moves = await api.call("GET", `/api/items/${item.id}/moves`);
    expect(moves.status).toBe(200);
    expect(moves.data.map((m: any) => [m.from?.key ?? null, m.to.key, m.by])).toEqual([
      [null, "backlog", "user"],
      ["backlog", "in_motion", "agent"],
      ["in_motion", "to_test", null],
      ["to_test", "done", "user"],
    ]);
    expect(moves.data[3].from).toEqual({ key: "to_test", label: "To test", kind: "review" });

    expect((await api.call("GET", `/api/projects/${a.key}/moves`)).data).toEqual(moves.data);
    expect((await api.call("GET", `/api/projects/${a.id}/moves?since=2020-01-01&until=2020-02-01`)).data).toEqual([]);
    expect((await api.call("GET", `/api/projects/${a.id}/moves?since=2020-01-01&until=`)).data).toHaveLength(4);
    for (const zone of ["+02:00", "%2B02:00"]) expect((await api.call("GET", `/api/projects/${a.id}/moves?since=2020-01-01T00:00:00${zone}`)).data).toHaveLength(4);
    expect((await api.call("GET", `/api/projects/${a.id}/moves?since=2020-01-01%2009:00`)).status).toBe(400);
    expect((await api.call("GET", `/api/projects/${a.id}/moves?since=soon`)).status).toBe(400);
    expect((await api.call("GET", "/api/items/nope/moves")).status).toBe(404);
  });
});

describe("issues", () => {
  it("files, counts, lists and triages over REST", async () => {
    const api = setup();
    const { a, b, alpha } = await seed(api);
    const report = { title: "Login fails", reporter: "watcher", fingerprint: "login", cwd: alpha };
    // Sent together: one issue, counted twice.
    const both = await Promise.all([api.call("POST", `/api/projects/${b.key}/issues`, report), api.call("POST", `/api/projects/${b.key}/issues`, report)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    const list = (await api.call("GET", `/api/projects/${b.key}/issues`)).data;
    expect(list).toMatchObject({ open: 1, closed: 0, issues: [{ key: `${b.key}-I1`, count: 2, from: { cwd: alpha, project: { id: a.id } } }] });
    expect((await api.call("GET", `/api/issues/${b.key}-I1`)).data).toMatchObject({ details: null, state: "open" });

    const both2 = await Promise.all([1, 2].map(() => api.call("POST", `/api/issues/${b.key}-I1/triage`, { action: "accept", status: "planned", position: "top" })));
    expect(both2.map((r) => r.status)).toEqual([200, 200]);
    expect(both2[0]!.data.item.id).toBe(both2[1]!.data.item.id);
    expect((await api.call("GET", `/api/items?projectId=${b.id}`)).data).toHaveLength(1);
    expect((await api.call("GET", `/api/projects/${b.key}/issues?state=closed`)).data.issues[0]).toMatchObject({ state: "accepted", item: { status: "planned" } });

    expect((await api.call("POST", `/api/issues/${b.key}-I1/triage`, { action: "dismiss" })).status).toBe(409);
    expect((await api.call("POST", `/api/projects/nope/issues`, report)).status).toBe(404);
    expect((await api.call("POST", `/api/projects/${b.key}/issues`, { title: "no reporter" })).status).toBe(400);
  });

  it("dismisses several at once, and opens them again", async () => {
    const api = setup();
    const { b } = await seed(api);
    for (const title of ["one", "two", "three"]) await api.call("POST", `/api/projects/${b.key}/issues`, { title, reporter: title === "three" ? "you" : "me" });
    const many = (body: unknown) => api.call("POST", `/api/projects/${b.key}/issues/triage`, body);
    const { status, data } = await many({ action: "dismiss", reporter: "me" });
    expect(status).toBe(200);
    expect(data).toMatchObject({ issues: [{ key: `${b.key}-I1` }, { key: `${b.key}-I2` }], left: [], open: 1, closed: 2 });
    expect((await many({ action: "reopen", issues: [`${b.key}-I1`, `${b.key}-I2`] })).data).toMatchObject({ open: 3, closed: 0 });
    expect((await many({ action: "accept", issues: [`${b.key}-I1`] })).status).toBe(400);
    expect((await api.call("POST", "/api/projects/nope/issues/triage", { action: "dismiss", reporter: "me" })).status).toBe(404);
  });

  it("takes none from another web page", async () => {
    const api = setup();
    const { b } = await seed(api);
    for (const origin of ["http://evil.com", "null", "http://localhost:5173"]) {
      // text/plain is what a page may send to another origin without asking first.
      const res = await api.app.request(`/api/projects/${b.key}/issues`, { method: "POST", headers: { host: HOST, origin, "content-type": "text/plain" }, body: JSON.stringify({ title: "x", reporter: "page" }) });
      expect(res.status).toBe(403);
    }
    expect((await api.call("GET", `/api/projects/${b.key}/issues`)).data.open).toBe(0);
  });

  it("records the column a card starts in, by who accepted its issue", async () => {
    const api = setup();
    const { b } = await seed(api);
    for (const title of ["from the page", "from an agent"]) await api.call("POST", `/api/projects/${b.key}/issues`, { title, reporter: "watcher" });
    const page = await api.app.request(`/api/issues/${b.key}-I1/triage`, {
      method: "POST",
      headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "accept", status: "planned" }),
    });
    expect(page.status).toBe(200);
    const mcp = await api.app.request("/mcp", {
      method: "POST",
      headers: { host: HOST, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "triage_issues", arguments: { issue_id: `${b.key}-I2`, action: "accept" }, _meta: { "slateboard/client": "claude-code" } },
      }),
    });
    expect(mcp.status).toBe(200);
    const moves = (await api.call("GET", `/api/projects/${b.id}/moves`)).data;
    expect(moves.map((m: any) => [m.from, m.to.key, m.by, m.client])).toEqual([
      [null, "planned", "user", null],
      [null, "backlog", "agent", "claude-code"],
    ]);
  });
});

describe("threads", () => {
  it("are read and written over http; what the page writes is the user's", async () => {
    const api = setup();
    const { a: project } = await seed(api);
    const item = (await api.call("POST", "/api/items", { projectId: project.id, title: "Importer" })).data;
    const post = (body: unknown) => api.call("POST", `/api/items/${item.key}/messages`, body);
    const note = await post({ kind: "handoff", handoff: { done: "a", left: "b" }, name: "script" });
    expect([note.status, note.data]).toMatchObject([201, { key: `${project.key}-M1`, author: { by: null, name: "script" }, handoff: { done: "a", left: "b" } }]);
    const asked = (await post({ kind: "question", text: "Which?" })).data;
    const fromPage = await api.app.request(`/api/items/${item.key}/messages`, { method: "POST", headers: { host: HOST, origin: `http://${HOST}`, "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
    expect(await fromPage.json()).toMatchObject({ kind: "note", author: { by: "user" } });
    expect((await api.call("GET", `/api/items/${item.key}/messages`)).data).toMatchObject({ openQuestions: 1, messages: [{ kind: "handoff" }, { kind: "question" }, { kind: "note" }] });
    expect((await api.call("GET", "/api/questions")).data).toMatchObject({ count: 1, questions: [{ id: asked.id, project: { key: project.key } }] });
    expect((await api.call("GET", `/api/questions?projectId=${project.key}`)).data).toMatchObject({ count: 1 });
    expect((await api.call("GET", "/api/questions?projectId=nope")).status).toBe(404);
    expect((await api.call("POST", `/api/messages/${asked.key}/resolve`, { answer: "CSV" })).data.question.resolved).toMatchObject({ answer: "CSV" });
    expect((await api.call("POST", `/api/messages/${asked.key}/resolve`, { answer: "JSON" })).status).toBe(409);
    expect((await api.call("DELETE", `/api/messages/${asked.key}`)).status).toBe(200);
    expect((await api.call("GET", `/api/messages/${asked.key}`)).status).toBe(404);
    const own = await api.call("POST", `/api/projects/${project.key}/messages`, { text: "Staging moved", name: "ops" });
    expect(own).toMatchObject({ status: 201, data: { itemId: null, projectId: project.id } });
    expect((await api.call("GET", `/api/projects/${project.key}/messages`)).data).toMatchObject({ project: { key: project.key }, messages: [{ id: own.data.id }] });
    expect((await api.call("GET", `/api/projects/${project.key}/board`)).data.projectMessages).toMatchObject({ count: 1, notes: [{ id: own.data.id }] });
    expect((await api.call("POST", `/api/projects/${project.key}/messages`, { itemId: item.id, text: "x" })).status).toBe(400);
    expect((await api.call("POST", "/api/projects/nope/messages", { text: "x" })).status).toBe(404);
    expect((await post({ text: "" })).status).toBe(400);
    expect((await api.call("GET", "/api/items/nope/messages")).status).toBe(404);
    const foreign = await api.app.request(`/api/items/${item.key}/messages`, { method: "POST", headers: { host: HOST, origin: "http://evil.example", "content-type": "text/plain" }, body: JSON.stringify({ text: "x" }) });
    expect(foreign.status).toBe(403);
  });
});

describe("reviews", () => {
  it("are started, filed, read, settled and deleted over http", async () => {
    const api = setup();
    const { a: project } = await seed(api);
    const item = (await api.call("POST", "/api/items", { projectId: project.id, title: "Importer" })).data;
    const start = await api.call("POST", "/api/reviews", { itemId: item.key, reviewer: "Codex", commit: "abc1234" });
    expect([start.status, start.data]).toMatchObject([201, { key: `${project.key}-R1`, state: "writing", author: { by: null, name: "Codex" }, others: [] }]);
    const whole = await api.call("POST", "/api/reviews", { itemId: item.key, reviewer: "Fable", commit: "abc1234", verdict: "changes", findings: [{ severity: "low", text: "Slow" }] });
    expect(whole.data).toMatchObject({ verdict: "changes", others: [{ key: start.data.key }] });
    const url = `/api/items/${item.key}/reviews`;
    expect((await api.call("GET", url)).data).toMatchObject({ openFindings: 1, reviews: [{}, { withheld: true, findings: [] }] });
    expect((await api.call("GET", `${url}?all=true`)).data).toMatchObject({ openFindings: 1, reviews: [{}, { findings: [{ text: "Slow" }] }] });
    expect((await api.call("GET", `${url}?as=${whole.data.key}`)).data.reviews[1].findings).toHaveLength(1);
    expect((await api.call("POST", `/api/reviews/${start.data.key}/file`, { verdict: "clear" })).data).toMatchObject({ verdict: "clear" });
    expect((await api.call("POST", `/api/reviews/${start.data.key}/file`, { verdict: "clear" })).status).toBe(409);
    expect((await api.call("GET", `/api/reviews/${whole.data.key}`)).data.findings).toHaveLength(1);
    const settled = await api.call("POST", "/api/findings/settle", { findings: [{ finding: `${whole.data.key}.1`, state: "declined", reason: "Fast enough" }] });
    expect(settled.data).toMatchObject({ findings: [{ state: "declined" }] });
    expect((await api.call("POST", "/api/findings/settle", { findings: [] })).status).toBe(400);
    expect((await api.call("DELETE", `/api/reviews/${whole.data.key}`)).status).toBe(200);
    expect((await api.call("GET", `/api/reviews/${whole.data.key}`)).status).toBe(404);
  });
});

describe("waiting on an item", () => {
  it("answers when something arrives, for as many wake-ups as the user allows", async () => {
    const api = setup();
    const ws = await api.call("POST", "/api/workspaces", { name: "waits", rootPath: tempDir() });
    const project = await api.call("POST", "/api/projects", { workspaceId: ws.data.id, name: "app", noRepository: true });
    const item = await api.call("POST", "/api/items", { projectId: project.data.id, title: "Importer" });
    const url = `/api/items/${item.data.key}`;
    expect(await api.call("POST", `${url}/wait`, { seconds: 0 })).toMatchObject({ status: 409, data: { error: { code: "wakes_off" } } });
    expect((await api.call("PUT", `${url}/wakes`, {})).status).toBe(400);
    expect((await api.call("PUT", `${url}/wakes`, { wakes: 1 })).data.wakes).toBe(1);
    const waits = api.call("POST", `${url}/wait`, { seconds: 20 });
    await new Promise((r) => setTimeout(r, 50));
    await api.call("POST", `${url}/messages`, { kind: "handoff", handoff: { done: "a", left: "b" } });
    expect((await waits).data).toMatchObject({ arrived: [{ kind: "handoff" }], wakes: 0 });
    expect((await api.call("GET", `${url}/messages`)).data.wakes).toBe(0);
  });
});
