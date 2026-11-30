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
    '---\nname: be-brief\ndescription: "Lead with the result; detail on request"\nmetadata:\n  type: feedback\n---\n\nSay the result first.\n\n**Why:** they read the first line. See [[store-entry]] and [[not-written]].\n**How to apply:** name worktrees app-<topic>.\n',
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
  const rows = page.getByRole("list", { name: "Memories" }).getByRole("button");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "store-entry" })).toContainText("1 gone");
  await expect(rows.filter({ hasText: "be-brief" })).not.toContainText("gone");

  // Filters: by type, by stale, by text.
  await page.getByRole("radio", { name: "Feedback" }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole("radio", { name: "All" }).click();
  await page.getByRole("button", { name: /^Stale/ }).click();
  await expect(rows).toHaveText([/store-entry/]);
  await page.getByRole("button", { name: /^Stale/ }).click();
  await page.getByRole("searchbox", { name: "Filter memories" }).fill("first line");
  await expect(rows).toHaveText([/be-brief/]);
  await page.getByRole("searchbox", { name: "Filter memories" }).fill("");

  // A row opens the sheet, in the URL; Esc closes it.
  await rows.filter({ hasText: "store-entry" }).click();
  const sheet = page.getByRole("complementary", { name: "Memory" });
  await expect(sheet.getByRole("heading", { name: "store-entry" })).toBeVisible();
  await expect(sheet.getByRole("region", { name: "No longer in the code" })).toContainText("src/db.ts");
  await expect(page).toHaveURL(/memory=store\.md/);
  if (SHOTS) {
    await page.waitForTimeout(300); // the sheet slides in
    await page.screenshot({ path: path.join(SHOTS, "notes-sheet-light.png") });
  }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await rows.filter({ hasText: "be-brief" }).click();
  await expect(sheet).toContainText("they read the first line");
  // A line break is kept, and <topic> is text, not a dropped tag.
  await expect(sheet).toContainText("name worktrees app-<topic>.");
  expect(await sheet.locator("p", { hasText: "How to apply" }).locator("br").count()).toBe(1);
  // [[name]] opens that memory; one not written yet stays text.
  await expect(sheet.getByRole("link", { name: "not-written" })).toHaveCount(0);
  await sheet.getByRole("link", { name: "store-entry" }).click();
  await expect(sheet.getByRole("heading", { name: "store-entry" })).toBeVisible();
  await expect(page).toHaveURL(/memory=store\.md/);
  await page.goBack();
  await expect(sheet.getByRole("heading", { name: "be-brief" })).toBeVisible();
  await page.reload();
  await expect(sheet.getByRole("heading", { name: "be-brief" })).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, "notes-sheet-dark.png") });
    await page.keyboard.press("Escape");
    await page.screenshot({ path: path.join(SHOTS, "notes-list-dark.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOTS, "notes-phone-list.png") });
    await rows.first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, "notes-phone.png") });
  }
});
