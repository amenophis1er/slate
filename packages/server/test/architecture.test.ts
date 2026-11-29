import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ARCHITECTURE_DIR, type SlateEvent, Store, createServices } from "@slate/core";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";

const HOST = "127.0.0.1:4848";
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-arch-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function setup() {
  const store = Store.open({ memory: true });
  const services = createServices(store);
  cleanups.push(() => store.close());
  cleanups.push(() => services.architecture.close());
  const app = createApp({ services, port: 4848, version: "1.0.0", uiDir: tempDir() });
  async function call(url: string) {
    const res = await app.request(url, { headers: { host: HOST } });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, type, data: (type.includes("json") ? await res.json() : await res.text()) as any };
  }
  const root = tempDir();
  const repo = path.join(root, "app");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  const ws = services.workspaces.create({ name: "personal", rootPath: root });
  const project = services.projects.create({ workspaceId: ws.id, name: "app", path: repo });
  return { services, call, repo, project, dir: path.join(repo, ARCHITECTURE_DIR) };
}

function write(dir: string, files: Record<string, string>) {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
}

function nextEvent(services: Awaited<ReturnType<typeof setup>>["services"], type: string, ms = 3000): Promise<SlateEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`no ${type} within ${ms} ms`));
    }, ms);
    const off = services.events.subscribe((e) => {
      if (e.type !== type) return;
      clearTimeout(timer);
      off();
      resolve(e);
    });
  });
}

describe("architecture views", () => {
  it("lists nothing for a project without docs/architecture", async () => {
    const { call, project } = await setup();
    const res = await call(`/api/projects/${project.id}/architecture`);
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });

  it("lists the .md views in the generator's order with their first heading as title", async () => {
    const { call, project, dir } = await setup();
    write(dir, {
      "flow-move-item.md": "# Flow: move_item with a commit\n",
      "packages.md": "intro\n\n# Package view\n",
      "system.md": "# System view\n\n```mermaid\nflowchart LR\n```\n",
      "notes.md": "no heading\n",
      "facts.json": "{}",
      ".hidden.md": "# Hidden\n",
    });
    const res = await call(`/api/projects/${project.id}/architecture`);
    expect(res.data.map((v: { name: string }) => v.name)).toEqual(["system", "packages", "flow-move-item", "notes"]);
    expect(res.data[0]).toMatchObject({ name: "system", title: "System view", file: "docs/architecture/system.md", size: 43 });
    expect(new Date(res.data[0].mtime).getTime()).toBeGreaterThan(0);
    expect(res.data[1].title).toBe("Package view");
    expect(res.data[3].title).toBe("notes");
  });

  it("returns a view's markdown", async () => {
    const { call, project, dir } = await setup();
    write(dir, { "system.md": "# System view\n" });
    const res = await call(`/api/projects/${project.id}/architecture/system`);
    expect(res.status).toBe(200);
    expect(res.type).toContain("text/markdown");
    expect(res.data).toBe("# System view\n");
  });

  it("reads only .md files directly inside docs/architecture", async () => {
    const { call, project, dir, repo } = await setup();
    write(dir, { "system.md": "# System\n", "facts.json": "{}" });
    write(path.join(dir, "sub"), { "inner.md": "# Inner\n" });
    writeFileSync(path.join(repo, "SECRET.md"), "# secret\n");
    const outside = tempDir();
    writeFileSync(path.join(outside, "elsewhere.md"), "# elsewhere\n");
    symlinkSync(path.join(outside, "elsewhere.md"), path.join(dir, "link.md"));
    symlinkSync(path.join(repo, "SECRET.md"), path.join(dir, "up.md"));

    for (const name of ["facts.json", "facts", "system.md", "sub", "link", "up", "..", "%2E%2E%2FSECRET", "..%2F..%2FSECRET", "sub%2Finner", "%2Fetc%2Fpasswd"]) {
      const res = await call(`/api/projects/${project.id}/architecture/${name}`);
      expect(res.status, name).toBe(404);
      expect(res.data.error.code, name).toBe("not_found");
    }
    const list = await call(`/api/projects/${project.id}/architecture`);
    expect(list.data.map((v: { name: string }) => v.name)).toEqual(["system"]);
  });

  it("refuses a docs/architecture that is a symlink out of the project", async () => {
    const { call, project, repo } = await setup();
    const outside = tempDir();
    write(outside, { "system.md": "# Outside\n" });
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    symlinkSync(outside, path.join(repo, ARCHITECTURE_DIR));
    expect((await call(`/api/projects/${project.id}/architecture`)).data).toEqual([]);
    expect((await call(`/api/projects/${project.id}/architecture/system`)).status).toBe(404);
  });

  it("404s for an unknown project", async () => {
    const { call } = await setup();
    expect((await call("/api/projects/nope/architecture")).status).toBe(404);
  });

  it("refuses a view larger than 256 KB", async () => {
    const { call, project, dir } = await setup();
    write(dir, { "big.md": `# Big\n${"x".repeat(300 * 1024)}` });
    expect((await call(`/api/projects/${project.id}/architecture`)).data).toEqual([]);
    const res = await call(`/api/projects/${project.id}/architecture/big`);
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("too_large");
  });
});

describe("architecture watch", () => {
  it("publishes architecture.changed once per burst of changes after the views are listed", async () => {
    const { services, call, project, dir } = await setup();
    write(dir, { "system.md": "# System\n" });
    await call(`/api/projects/${project.id}/architecture`);
    expect(services.architecture.watching()).toEqual([project.id]);

    const seen: SlateEvent[] = [];
    services.events.subscribe((e) => e.type === "architecture.changed" && seen.push(e));
    const changed = nextEvent(services, "architecture.changed");
    write(dir, { "system.md": "# System v2\n", "packages.md": "# Packages\n" });
    const event = await changed;
    expect(event).toMatchObject({ type: "architecture.changed", projectId: project.id, workspaceId: project.workspaceId, id: project.id });
    await new Promise((r) => setTimeout(r, 400));
    expect(seen).toHaveLength(1);
  });

  it("notices the directory appearing and going away", async () => {
    const { services, call, project, dir } = await setup();
    expect((await call(`/api/projects/${project.id}/architecture`)).data).toEqual([]);
    let changed = nextEvent(services, "architecture.changed");
    write(dir, { "system.md": "# System\n" });
    await changed;
    expect((await call(`/api/projects/${project.id}/architecture`)).data).toHaveLength(1);

    changed = nextEvent(services, "architecture.changed");
    unlinkSync(path.join(dir, "system.md"));
    rmSync(dir, { recursive: true });
    await changed;
    expect((await call(`/api/projects/${project.id}/architecture`)).data).toEqual([]);
  });

  it("drops the watch when the project is removed, and on close", async () => {
    const { services, call, project } = await setup();
    await call(`/api/projects/${project.id}/architecture`);
    expect(services.architecture.watching()).toEqual([project.id]);
    services.projects.remove(project.id);
    expect(services.architecture.watching()).toEqual([]);

    const again = await setup();
    await again.call(`/api/projects/${again.project.id}/architecture`);
    again.services.architecture.close();
    expect(again.services.architecture.watching()).toEqual([]);
  });

  it("reaches SSE subscribers of the project's workspace", async () => {
    const { services, project } = await setup();
    const app = createApp({ services, port: 4848, version: "1.0.0", uiDir: tempDir() });
    const controller = new AbortController();
    cleanups.push(() => controller.abort());
    const res = await app.request(`/api/events?workspaceId=${project.workspaceId}`, { headers: { host: HOST }, signal: controller.signal });
    const reader = res.body!.getReader();
    await reader.read(); // ": connected"
    services.events.publish({ type: "architecture.changed", workspaceId: project.workspaceId, projectId: project.id, id: project.id, at: new Date().toISOString() });
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain("event: architecture.changed");
    await reader.cancel();
  });
});
