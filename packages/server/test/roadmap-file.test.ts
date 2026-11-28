import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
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

describe("roadmap file on the running server", () => {
  it("follows the board a moment after each change, and reports its state", async () => {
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
    await call("POST", "/items", { projectId: project.id, title: "Written by the server" });
    const file = path.join(root, "app", "docs", "ROADMAP.md");
    await expect.poll(() => existsSync(file) && readFileSync(file, "utf8").includes("Written by the server"), { timeout: 4000 }).toBe(true);
    expect(await call("GET", `/projects/${project.id}/roadmap-file`)).toMatchObject({ state: "current", file: "docs/ROADMAP.md" });
  });
});
