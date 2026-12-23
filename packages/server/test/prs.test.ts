import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Store, createServices } from "@slate/core";
import { afterEach, expect, it, vi } from "vitest";
import { fakeGh, withRemotes } from "../../core/test/fake-gh.js";
import { createApp } from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

it("serves pull request status apart from the board and the item, which never ask for it", async () => {
  const gh = fakeGh({ hosts: ["github.com"], prs: { "github.com/ada/app#7": ["OPEN", false, "FAILURE"] }, delay: 300 });
  cleanups.push(gh.restore);
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-prs-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const store = Store.open({ memory: true });
  cleanups.push(() => store.close());
  const services = createServices(store);
  cleanups.push(services.prs.close);
  const app = createApp({ services, port: 4848, version: "1.0.0", uiDir: root });
  const get = async (url: string) => {
    const res = await app.request(url, { headers: { host: "127.0.0.1:4848" } });
    return { status: res.status, data: (await res.json()) as any };
  };
  const repo = path.join(root, "app");
  mkdirSync(repo);
  withRemotes(repo, { origin: "https://github.com/ada/app.git" });
  services.workspaces.create({ name: "ws", rootPath: root });
  const project = services.projects.create({ name: "app", path: repo });
  const item = services.items.create({ projectId: project.id, title: "Ship it", refs: [{ type: "pr", target: "#7" }] });

  expect((await get(`/api/projects/${project.id}/board`)).status).toBe(200);
  expect((await get(`/api/items/${item.id}`)).data.refs[0]).not.toHaveProperty("pr");
  expect(gh.lines()).toEqual([]);

  // By key, as the other routes take one.
  expect((await get(`/api/projects/${project.key}/prs`)).data).toEqual({ items: {}, pending: true });
  expect((await get(`/api/items/${item.key}/prs`)).data).toEqual({ refs: {}, pending: true });
  const status = { number: 7, state: "open", checks: "failing" };
  await vi.waitFor(async () => expect((await get(`/api/projects/${project.id}/prs`)).data).toEqual({ items: { [item.id]: [status] }, pending: false }), { timeout: 5000 });
  expect((await get(`/api/items/${item.id}/prs`)).data).toEqual({ refs: { [item.refs[0]!.id]: status }, pending: false });
  expect(gh.queries()).toHaveLength(1);
  expect((await get("/api/items/nope/prs")).status).toBe(404);
});
