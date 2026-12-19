/**
 * An open item's layouts (sidebar, modal, full screen) and the tray it minimises to, against the built server (`pnpm -r build` first).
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
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-layout-")));
  mkdirSync(path.join(home, "ws", "app"), { recursive: true });
  mkdirSync(path.join(home, "ws2", "wide"), { recursive: true });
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


const SHOTS = process.env.SHOTS;

test("an open item switches between sidebar, modal and full screen, and minimises to the tray and back", async ({ page }) => {
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  const project = await api<{ id: string; key: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: path.join(home, "ws", "app") });
  const first = await api<{ id: string; key: string }>("POST", "/items", {
    projectId: project.id,
    title: "Portal: my tickets, new request, settings",
    status: "planned",
    priority: 3,
    milestone: "M1 Web",
    tags: ["portal"],
    details: "## What\n\nThe customer portal: **my tickets**, a new request form and settings, in French and English.\n\n- List with filters\n- Request form with attachments\n- Settings: language, notifications",
    refs: [{ type: "file", target: "design/screens/portal.html" }],
  });
  const second = await api<{ id: string; key: string }>("POST", "/items", { projectId: project.id, title: "Sign-in: magic link", status: "in_motion" });
  await api("POST", `/items/${second.id}/links`, { toId: first.id, kind: "blocks" });

  await page.goto(`${base}/${project.key}/board?item=${first.key}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  await expect(sheet).toContainText("Portal: my tickets");
  const box = async () => (await sheet.boundingBox())!;
  // The sidebar: beside the board, one column.
  expect((await box()).width).toBeLessThan(700);
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/item-sidebar.png` });

  // The layouts sit side by side in the head, the current one pressed.
  const layouts = sheet.getByRole("group", { name: "Item layout" });
  const pick = (name: string) => layouts.getByRole("button", { name, exact: true }).click();
  await expect(layouts.getByRole("button", { name: "Sidebar" })).toHaveAttribute("aria-pressed", "true");

  await pick("Modal");
  await expect(layouts.getByRole("button", { name: "Modal" })).toHaveAttribute("aria-pressed", "true");
  expect((await box()).width).toBeGreaterThan(900);
  // Two columns: the details beside the fields.
  const details = await sheet.getByRole("heading", { name: "Details" }).boundingBox();
  const status = await sheet.getByLabel("Status").boundingBox();
  expect(status!.x).toBeGreaterThan(details!.x + 400);
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/item-modal.png` });

  await pick("Full screen");
  expect((await box()).width).toBeGreaterThan(1100);
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/item-full.png` });

  // The layout is remembered: another item opens the same way, and so does a reload.
  await page.reload();
  await expect(sheet).toContainText("Portal: my tickets");
  expect((await box()).width).toBeGreaterThan(1100);

  // Minimise parks it in the tray; m does the same from the keyboard.
  await sheet.getByRole("button", { name: "Minimise" }).click();
  await expect(sheet).toHaveCount(0);
  const tray = page.getByRole("region", { name: "Minimized items" });
  await expect(tray).toContainText(first.key);
  await page.goto(`${base}/${project.key}/board?item=${second.key}`);
  await expect(sheet).toContainText("Sign-in: magic link");
  await page.keyboard.press("m");
  await expect(sheet).toHaveCount(0);
  await expect(tray.getByRole("button", { name: /^Restore / })).toHaveCount(2);
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/item-tray.png` });

  // A chip opens its item again and leaves the tray.
  await tray.getByRole("button", { name: `Restore ${first.key}` }).click();
  await expect(sheet).toContainText("Portal: my tickets");
  await expect(tray.locator(".st-tray-item")).toHaveCount(1);
  // The page behind the open item, the tray with it, is inert: Esc closes the item first.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  // × lets a chip go; the tray hides when empty.
  await tray.getByRole("button", { name: `Remove ${second.key} from tray` }).click();
  await expect(tray).toHaveCount(0);
  await page.goto(`${base}/${project.key}/board?item=${first.key}`);
  await expect(sheet).toContainText("Portal: my tickets");

  // A phone has one layout: the item takes the view, whatever was picked, and the picker is not offered.
  await page.setViewportSize({ width: 390, height: 800 });
  expect((await box()).width).toBeGreaterThan(380);
  await expect(layouts).toHaveCount(0);
  if (SHOTS) await page.waitForTimeout(500), await page.screenshot({ path: `${SHOTS}/item-phone.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  // A click on the modal's scrim closes it.
  await pick("Modal");
  await page.mouse.click(10, 400);
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem("slate.itemLayout"));
});

test("the sidebar's left edge resizes it, and the width is remembered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e-resize", rootPath: path.join(home, "ws2") });
  const project = await api<{ id: string; key: string }>("POST", "/projects", { workspaceId: ws.id, name: "wide", path: path.join(home, "ws2", "wide") });
  const item = await api<{ id: string; key: string }>("POST", "/items", { projectId: project.id, title: "Resize me", status: "planned" });

  await page.goto(`${base}/${project.key}/board?item=${item.key}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  await expect(sheet).toContainText("Resize me");
  // Once it has slid in.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const width = async () => (await sheet.boundingBox())!.width;
  const start = await width();
  const edge = sheet.getByRole("separator", { name: "Resize item" });
  const at = (await edge.boundingBox())!;
  const y = at.y + at.height / 2;
  await page.mouse.move(at.x + at.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(at.x - 300, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(start + 280);
  const dragged = await width();
  await page.reload();
  await expect(sheet).toContainText("Resize me");
  expect(Math.abs((await width()) - dragged)).toBeLessThan(2);

  // Arrow keys nudge it; a double click goes back to the default width.
  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBeLessThan(dragged - 10);
  // No narrower than its least.
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
  expect(await width()).toBeGreaterThanOrEqual(359);
  await edge.dblclick();
  await expect.poll(width).toBe(start);
  expect(await page.evaluate(() => localStorage.getItem("slate.drawerWidth"))).toBeNull();
});

test("one edit goes on across layouts; Esc leaves a field first, then closes the item", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  mkdirSync(path.join(home, "ws3", "edit"), { recursive: true });
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e-edit", rootPath: path.join(home, "ws3") });
  const project = await api<{ id: string; key: string }>("POST", "/projects", { workspaceId: ws.id, name: "edit", path: path.join(home, "ws3", "edit") });
  const item = await api<{ id: string; key: string }>("POST", "/items", { projectId: project.id, title: "Keep my words", status: "planned" });

  await page.goto(`${base}/${project.key}/board?item=${item.key}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  const details = sheet.getByRole("textbox", { name: "Details" });
  await details.click();
  await page.keyboard.type("Half a thought");
  await sheet.getByRole("group", { name: "Item layout" }).getByRole("button", { name: "Full screen" }).click();
  await expect(details).toBeFocused();
  await page.keyboard.type(", finished");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  await expect.poll(async () => (await api<{ details: string }>("GET", `/items/${item.id}`)).details).toBe("Half a thought, finished");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/item=/);
  await page.evaluate(() => localStorage.removeItem("slate.itemLayout"));
});
