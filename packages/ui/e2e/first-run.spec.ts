/**
 * The first-run page against the built server (`pnpm -r build` first), started with an empty SLATE_HOME: what an agent
 * creates while the page is open shows without a reload.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
let server: ChildProcess;
let home: string;
let base: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

async function api<T = Record<string, unknown>>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-first-")));
  mkdirSync(path.join(home, "ws", "app"), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("the first workspace and project an agent creates show on the open first-run page", async ({ page }) => {
  await page.goto(`${base}/`);
  await expect(page.getByRole("heading", { name: "Create a workspace" })).toBeVisible();
  await expect(page.locator(".st-snippet").first()).toContainText("slate connect --port ");
  // The page has to be listening before the agent writes.
  await page.waitForTimeout(300);
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  const project = await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: path.join(home, "ws", "app") });
  await expect(page.getByRole("heading", { name: "Create a workspace" })).toHaveCount(0);
  await expect(page.locator(`[data-project-id="${project.id}"]`)).toContainText("app");
  await api("POST", "/items", { projectId: project.id, title: "First thing", status: "in_motion" });
  await expect(page.locator(`[data-project-id="${project.id}"]`)).toContainText("First thing");
});
