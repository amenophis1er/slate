/**
 * The personal space against the built server (`pnpm -r build` first): artifacts that belong to no repository.
 * SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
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

async function mcp<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  const result = JSON.parse(data).result as { isError?: boolean; content: { text: string }[] };
  if (result.isError) throw new Error(`${name}: ${result.content[0]!.text}`);
  return JSON.parse(result.content[0]!.text) as T;
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-personal-")));
  mkdirSync(path.join(home, "ws", "app"), { recursive: true });
  mkdirSync(path.join(home, "downloads"), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  const project = await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: path.join(home, "ws", "app") });
  await api("POST", "/items", { projectId: project.id, title: "Something to do", status: "in_motion" });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("the personal space holds artifacts that belong to no repository", async ({ page }) => {
  await page.goto(`${base}/`);
  const space = page.getByRole("region", { name: "Your space" });
  await expect(space.getByRole("button", { name: "Start your space" })).toBeVisible();
  expect((await api<{ project: unknown }>("GET", "/personal")).project).toBeNull();

  // Started from Home: a space of artifacts, with no board.
  await space.getByRole("button", { name: "Start your space" }).click();
  await expect(page).toHaveURL(`${base}/ME/artifacts`);
  await expect(page.getByRole("heading", { name: "Your space" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Artifacts", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toHaveCount(0);
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, "personal-empty.png") });
  }
  await page.goto(`${base}/ME/board`);
  await expect(page).toHaveURL(`${base}/ME/artifacts`);

  // New document: it opens ready to be written.
  await page.getByRole("button", { name: "New artifact" }).click();
  await page.getByRole("menu", { name: "New artifact" }).getByRole("menuitem", { name: "Document" }).click();
  await expect(page).toHaveURL(`${base}/ME/artifacts/ME-A1`);
  const doc = page.getByRole("article");
  await doc.getByRole("textbox", { name: "Title" }).fill("Reading list");
  await doc.getByRole("textbox", { name: "Content" }).fill("# Reading list\n\n- [ ] The Pragmatic Programmer\n");
  await doc.getByRole("button", { name: "Save" }).click();
  await expect(doc.getByRole("heading", { name: "Reading list" })).toHaveCount(1);
  await expect(doc.getByRole("checkbox")).toHaveCount(1);
  await doc.getByRole("button", { name: "Back to artifacts" }).click();

  // An agent working where there is no project puts one here, and the open list shows it.
  const outside = path.join(home, "downloads");
  await expect(mcp("create_artifact", { cwd: outside, title: "Trip budget", content: "x" })).rejects.toThrow(/personal: true/);
  const made = await mcp<{ key: string }>("create_artifact", { cwd: outside, personal: true, kind: "sheet", title: "Trip budget", content: JSON.stringify({ columns: ["Item", "Cost"], rows: [["Train", 120]] }) });
  expect(made.key).toBe("ME-A2");
  const list = page.getByRole("list", { name: "Artifacts" });
  await expect(list.getByRole("button")).toHaveCount(2);
  await expect(list.getByRole("button").first()).toContainText("Trip budget");

  // Home lists them, and keeps the space out of the projects and the workspaces.
  await page.goto(`${base}/`);
  await expect(space.getByRole("button", { name: /Trip budget/ })).toBeVisible();
  await expect(space.getByRole("button", { name: /Reading list/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Projects" })).not.toContainText("Personal");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "personal-home.png") });
  await space.getByRole("button", { name: /Trip budget/ }).click();
  await expect(page).toHaveURL(`${base}/ME/artifacts/ME-A2`);
  await expect(page.getByRole("grid", { name: "Sheet" })).toContainText("Train");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(`${base}/ME/artifacts`);

  // A project's board is untouched by it: its workspace is still the one picked for it.
  await page.goto(`${base}/`);
  await page.locator("[data-project-id]").filter({ hasText: "app" }).first().click();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Search and commands" }).first().click();
  await expect(page.getByRole("option", { name: /New artifact: sheet/ })).toBeVisible();
});
