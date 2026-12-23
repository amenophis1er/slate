import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { start } from "../src/index.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const temp = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-roadmap-")));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

async function running() {
  const home = temp();
  const root = temp();
  mkdirSync(path.join(root, "app", ".git"), { recursive: true });
  const port = 47000 + Math.floor(Math.random() * 1000);
  const server = await start({ home, port, version: "test", fetchLatest: null });
  if (server.status !== "started") throw new Error("expected start");
  cleanups.push(() => server.close());
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return res.json() as Promise<any>;
  };
  await call("POST", "/workspaces", { name: "w", rootPath: root });
  const project = await call("POST", "/projects", { name: "app", path: path.join(root, "app") });
  await call("PATCH", `/projects/${project.id}`, { roadmapFile: "docs/ROADMAP.md" });
  return { call, port, project, file: path.join(root, "app", "docs", "ROADMAP.md") };
}

describe("roadmap file on the running server", () => {
  it("follows the board a moment after each change, and reports its state", async () => {
    const { call, project, file } = await running();
    await call("POST", "/items", { projectId: project.id, title: "Written by the server" });
    await expect.poll(() => existsSync(file) && readFileSync(file, "utf8").includes("Written by the server"), { timeout: 4000 }).toBe(true);
    expect(await call("GET", `/projects/${project.id}/roadmap-file`)).toMatchObject({ state: "current", file: "docs/ROADMAP.md" });
  });

  it("is left as it is by an issue", async () => {
    const { call, project, file } = await running();
    await expect.poll(() => existsSync(file), { timeout: 4000 }).toBe(true);
    rmSync(file);
    const issue = await call("POST", `/projects/${project.id}/issues`, { title: "Broken", reporter: "watcher" });
    await call("POST", `/issues/${issue.id}/triage`, { action: "dismiss" });
    await new Promise((r) => setTimeout(r, 1500));
    expect(existsSync(file)).toBe(false);
  });

  it.each(["REST", "MCP"])("is settled by an import over %s, also when the board changes at once", async (over) => {
    const { call, port, project, file } = await running();
    await call("POST", "/items", { projectId: project.id, title: "First" });
    await expect.poll(() => existsSync(file) && readFileSync(file, "utf8").includes("First"), { timeout: 4000 }).toBe(true);
    const text = readFileSync(file, "utf8").replace("First <!--", "First, by hand <!--");
    writeFileSync(file, text);
    const state = async () => (await call("GET", `/projects/${project.id}/roadmap-file`)).state;
    expect(await state()).toBe("edited");
    if (over === "REST") await call("POST", `/projects/${project.id}/import`, { markdown: text });
    else {
      await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "import_board", arguments: { project_id: project.id, markdown: text } } }),
      });
    }
    await call("POST", "/items", { projectId: project.id, title: "Added at once" });
    expect(await state()).not.toBe("edited");
    await expect.poll(() => readFileSync(file, "utf8"), { timeout: 4000 }).toMatch(/First, by hand[^]*Added at once/);
    expect(await state()).toBe("current");
  });
});
