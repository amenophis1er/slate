/**
 * The Notes tab against the built server (`pnpm -r build` first): Claude Code's memories of a project, read from a
 * CLAUDE_CONFIG_DIR fixture, with a memory that names code the repository no longer has. SLATE_E2E_SHOTS=<dir> also
 * saves light and dark screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
let withMemories: string;
let without: string;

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
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-notes-")));
  const repo = path.join(home, "ws", "app");
  const plain = path.join(home, "ws", "plain");
  mkdirSync(path.join(repo, "src"), { recursive: true });
  mkdirSync(plain, { recursive: true });
  writeFileSync(path.join(repo, "src/store.ts"), "export const openStore = () => 1;\n");
  const claude = path.join(home, "claude");
  const memory = path.join(claude, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"), "memory");
  mkdirSync(memory, { recursive: true });
  writeFileSync(path.join(memory, "MEMORY.md"), "- [Be brief](brief.md) — lead with the result\n");
  writeFileSync(
    path.join(memory, "brief.md"),
    '---\nname: be-brief\ndescription: "Lead with the result; detail on request"\nmetadata:\n  type: feedback\n---\n\nSay the result first.\n\n**Why:** they read the first line.\n',
  );
  writeFileSync(path.join(memory, "store.md"), "---\nname: store-entry\ndescription: The store opens in src/store.ts\nmetadata:\n  type: project\n---\n\nOpen it with `src/store.ts`, not `src/db.ts`.\n");
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), CLAUDE_CONFIG_DIR: claude }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  withMemories = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: repo })).id;
  without = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "plain", path: plain })).id;
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

const tabs = (page: import("@playwright/test").Page) => page.getByRole("tablist", { name: "View" });

test("the Notes tab lists Claude's memories and flags what the code no longer has", async ({ page }) => {
  await page.goto(`${base}/?project=${without}`);
  await expect(tabs(page).getByRole("tab", { name: "Roadmap" })).toBeVisible();
  await expect(tabs(page).getByRole("tab", { name: "Notes" })).toHaveCount(0);

  await page.goto(`${base}/?project=${withMemories}`);
  await tabs(page).getByRole("tab", { name: "Notes" }).click();
  await expect(page).toHaveURL(/view=notes/);
  await expect(page.getByRole("heading", { name: "Claude's memory" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("1 memory mentions code that is no longer there.");
  const cards = page.getByRole("listitem");
  await expect(cards).toHaveCount(2);
  // The stale one first.
  await expect(cards.first()).toContainText("store-entry");
  await expect(cards.first()).toContainText("No longer in the code: src/db.ts (path)");
  await expect(cards.nth(1)).toContainText("be-brief");
  await expect(cards.nth(1)).toContainText("feedback");
  await cards.nth(1).getByRole("button", { name: "Show the memory" }).click();
  await expect(cards.nth(1)).toContainText("they read the first line");
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, "notes-light.png"), fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: path.join(SHOTS, "notes-dark.png"), fullPage: true });
  }
});
