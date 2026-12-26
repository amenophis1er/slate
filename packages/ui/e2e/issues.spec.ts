/**
 * The Issues page against the built server (`pnpm -r build` first): reports arrive live, off the board, and are
 * accepted, closed as duplicates or dismissed. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
let server: ChildProcess;
let home: string;
let base: string;
let workspaceId: string;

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

/** The page as it is, wide and narrow, light and dark. */
async function shots(page: Page, name: string, into?: () => Promise<unknown>) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of [["wide", { width: 1440, height: 900 }], ["narrow", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(viewport);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await into?.();
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${scheme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

interface Made {
  id: string;
  key: string;
}

/** A project of its own for each test, and ways to file into it. */
async function project(name: string) {
  mkdirSync(path.join(home, "ws", name), { recursive: true });
  const made = await api<Made>("POST", "/projects", { workspaceId, name, path: path.join(home, "ws", name) });
  const file = (title: string, more: Record<string, unknown> = {}) => api<Made & { count: number; state: string }>("POST", `/projects/${made.id}/issues`, { title, reporter: "nightly-check", ...more });
  const add = (title: string, more: Record<string, unknown> = {}) => api<Made>("POST", "/items", { projectId: made.id, title, ...more });
  return { ...made, file, add };
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-issues-")));
  mkdirSync(path.join(home, "ws"), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), SLATE_NO_UPDATE_CHECK: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then(async (r) => ((await r.json()) as { pid: number }).pid === server.pid, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  workspaceId = (await api<Made>("POST", "/workspaces", { name: "studio", rootPath: path.join(home, "ws") })).id;
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("reports arrive live, off the board, and are accepted, closed as duplicates and dismissed", async ({ page }) => {
  const shop = await project("storefront");
  const till = await project("till");
  await shop.add("Rework the checkout page", { status: "in_motion" });
  const known = await shop.add("Cart total is off by the discount");
  await shop.add("Write the returns policy");
  await page.goto(`${base}/${shop.key}/issues`);
  await expect(page.getByText("Nothing reported yet.")).toBeVisible();
  await shots(page, "empty");

  // Filed elsewhere, it is here at once, with the count in the sidebar; a repeat counts.
  const cwd = path.join(home, "ws", "till");
  const total = await shop.file("Order total rounds the wrong way for three items", {
    reporter: "till agent",
    cwd,
    fingerprint: "order-total-rounding",
    details: "`POST /orders` answers **10.01** where the till has 10.00.\n\n1. Three items at 3.335\n2. Any voucher\n\n```\nexpected 1000, got 1001\n```",
  });
  const nav = page.locator(".st-sidebar-links").first();
  const row = (key: string) => page.locator(`[data-issue="${key}"]`);
  await expect(row(total.key)).toContainText("from till");
  await expect(nav.getByRole("button", { name: "Issues, 1 open" })).toBeVisible();
  for (let i = 0; i < 3; i++) await shop.file("again", { fingerprint: "order-total-rounding" });
  await expect(row(total.key)).toContainText("×4");
  await expect(row(total.key)).toContainText("last seen just now");

  const discount = await shop.file("Discount is taken twice", { reporter: "till agent", cwd });
  const slow = await shop.file("Search took 2.4 s");
  const disk = await shop.file("Disk is 81% full", { reporter: "backup script" });
  for (let i = 0; i < 39; i++) await shop.file("Search took 2.4 s");
  await expect(row(slow.key)).toContainText("×40");
  await shots(page, "list");
  await nav.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByText("Write the returns policy")).toBeVisible();
  await expect(page.getByText("Order total rounds")).toHaveCount(0);
  await nav.getByRole("button", { name: "Issues, 4 open" }).click();

  // By keyboard: open it, ask to accept, choose the column and the place.
  await row(total.key).getByRole("button", { expanded: false }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/${shop.key}/issues/${total.key}$`));
  await expect(row(total.key).getByText("expected 1000, got 1001")).toBeVisible();
  await shots(page, "open");
  await row(total.key).getByRole("button", { name: "Accept…" }).press("Enter");
  const form = page.getByRole("form", { name: `Accept ${total.key}` });
  await expect(form.getByLabel("Column")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(row(total.key).getByRole("button", { name: "Accept…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await form.getByLabel("Place").selectOption({ label: `After ${known.key} Cart total is off by the discount` });
  await shots(page, "accept", () => form.scrollIntoViewIfNeeded());
  await form.getByRole("button", { name: "Add to the board" }).press("Enter");
  const said = page.getByRole("status").filter({ hasText: "Accepted" });
  await expect(said).toBeFocused();
  await expect(row(total.key)).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Issues, 3 open" })).toBeVisible();
  const board = await api<{ columns: { key: string; items: { title: string }[] }[] }>("GET", `/projects/${shop.id}/board`);
  expect(board.columns.find((c) => c.key === "backlog")!.items.map((i) => i.title)).toEqual(["Cart total is off by the discount", "Order total rounds the wrong way for three items", "Write the returns policy"]);

  // The card links back to its report.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const card = page.getByRole("complementary", { name: "Item" });
  await expect(card.getByText("Reported as")).toBeVisible();
  await shots(page, "card");
  await card.getByRole("link", { name: total.key }).last().click();
  await expect(page.getByRole("button", { name: /^Closed \d/ })).toHaveAttribute("aria-pressed", "true");
  await expect(row(total.key)).toContainText("Accepted as");
  await expect(row(total.key).getByRole("button", { name: "Reopen" })).toHaveCount(0);

  // Duplicate of a card found by its text.
  await page.getByRole("button", { name: /^Open \d/ }).click();
  await row(discount.key).getByRole("button", { expanded: false }).click();
  await row(discount.key).getByRole("button", { name: "Duplicate of…" }).click();
  await page.getByRole("combobox", { name: "Search items to link" }).fill("cart");
  await expect(page.getByRole("option", { name: /Cart total/ })).toBeVisible();
  await shots(page, "duplicate");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: `as a duplicate of ${known.key}` })).toBeFocused();

  // Dismissed, undone, dismissed again; a repeat leaves it closed.
  const dismiss = async (key: string) => {
    await row(key).getByRole("button", { expanded: false }).click();
    await row(key).getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Dismissed ${key}` })).toBeVisible();
  };
  await dismiss(disk.key);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(disk.key)).toBeVisible();
  await dismiss(disk.key);
  await dismiss(slow.key);
  expect((await shop.file("Search took 2.4 s")).state).toBe("dismissed");
  await expect(page.getByText("No open issues.")).toBeVisible();
  await page.getByRole("button", { name: /^Closed \d/ }).click();
  await expect(row(slow.key)).toContainText("×41");
  await expect(row(slow.key)).toContainText("Dismissed");
  await expect(row(discount.key)).toContainText(`Duplicate of ${known.key}`);
  await shots(page, "closed");
  expect(till.id).toBeTruthy();
});

test("what a report says is text: no markup, no request, no overflow", async ({ page }) => {
  const app = await project("notes");
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(base) && !r.url().startsWith("data:")) outside.push(r.url());
  });
  let ran = false;
  page.on("dialog", (d) => {
    ran = true;
    void d.dismiss();
  });
  const evil = await app.file(`<img src=x onerror=alert(1)> ${"W".repeat(300)}`, {
    reporter: "<script>alert(2)</script>".padEnd(180, "m"),
    fingerprint: "f".repeat(200),
    cwd: path.join(home, "ws", "notes", "d".repeat(120)),
    details: `<script>alert(3)</script>\n\n![pixel](http://tracker.invalid/p.png)\n\n[go](javascript:alert(4)) ${"x".repeat(2000)}`,
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${base}/${app.key}/issues/${evil.key}`);
    const row = page.locator(`[data-issue="${evil.key}"]`);
    await expect(row.getByText("<script>alert(3)</script>")).toBeVisible();
    await expect(row.locator("img, script")).toHaveCount(0);
    await expect(row.getByRole("link", { name: "pixel" })).toBeVisible();
    await expect(row.locator('a[href^="javascript"]')).toHaveCount(0);
    expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".slate-page, .st-planning")].every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
  }
  expect(ran).toBe(false);
  expect(outside).toEqual([]);
});

test("an issue decided elsewhere shows as decided here, and one that is gone leaves the address", async ({ page }) => {
  const app = await project("ledger");
  const one = await app.file("Export is empty");
  await page.goto(`${base}/${app.key}/issues/${one.key.toLowerCase()}`);
  const row = page.locator(`[data-issue="${one.key}"]`);
  await expect(row.getByRole("button", { name: "Accept…" })).toBeVisible();
  const { item } = await api<{ item: Made }>("POST", `/issues/${one.id}/triage`, { action: "accept" });
  await expect(row).toContainText(`Accepted as ${item.key}`);
  await expect(row.getByRole("button", { name: "Accept…" })).toHaveCount(0);
  // Its card deleted, it says so, and can be opened again.
  await api("DELETE", `/items/${item.id}`);
  await expect(row).toContainText("Accepted, card deleted");
  await row.getByRole("button", { name: "Reopen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reopened" })).toBeVisible();
  await page.getByRole("button", { name: /^Open \d/ }).click();
  await expect(row).toBeVisible();

  await page.goto(`${base}/${app.key}/issues/${app.key}-I99`);
  await expect(page).toHaveURL(new RegExp(`/${app.key}/issues$`));
  await expect(row).toBeVisible();
});

test("Escape closes an open issue and gives the focus back to its row", async ({ page }) => {
  const app = await project("focus");
  const one = await app.file("Export is empty", { details: "Nothing in it." });
  await app.file("Export is empty");
  await page.goto(`${base}/${app.key}/issues`);
  const head = page.locator(`[data-issue="${one.key}"] > button`);
  await expect(head).toHaveAccessibleName(new RegExp(`^${one.key} Export is empty .*Reported 2 times.* nightly-check`));
  await head.click();
  await page.getByRole("button", { name: "Dismiss" }).focus();
  await page.keyboard.press("Escape");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(head).toBeFocused();
});

for (const [button, field] of [["Accept…", "Column"], ["Duplicate of…", "Search items to link"]] as const) {
  test(`an issue closed elsewhere takes the ${button} form with it, and says so`, async ({ page }) => {
    const app = await project(`race ${button.slice(0, 6)}`);
    const one = await app.file("Export is empty");
    await page.goto(`${base}/${app.key}/issues/${one.key}`);
    const row = page.locator(`[data-issue="${one.key}"]`);
    await row.getByRole("button", { name: button }).click();
    await expect(row.getByLabel(field)).toBeFocused();
    await api("POST", `/issues/${one.id}/triage`, { action: "dismiss" });
    await expect(row.getByRole("status")).toHaveText(`${one.key} was closed elsewhere: Dismissed.`);
    await expect(row.getByRole("status")).toBeFocused();
    await expect(row.getByLabel(field)).toHaveCount(0);
  });
}

test("a duplicate of a done card, undone, did not come back; another project's address leads to the issue", async ({ page }) => {
  const [app, lib] = [await project("undo"), await project("elsewhere")];
  const card = await app.add("Old one", { status: "done" });
  const one = await app.file("Export is empty");
  await api("POST", `/issues/${one.id}/triage`, { action: "duplicate", itemId: card.id });
  await page.goto(`${base}/${lib.key}/issues/${one.key}`);
  await expect(page).toHaveURL(new RegExp(`/${app.key}/issues/${one.key}$`));
  const row = page.locator(`[data-issue="${one.key}"]`);
  await row.getByRole("button", { name: "Reopen" }).click();
  await page.getByRole("button", { name: /^Open \d/ }).click();
  await row.getByRole("button", { expanded: false }).click();
  await expect(row.getByText("Reported by")).toBeVisible();
  await expect(row.getByText("Came back after")).toHaveCount(0);
});

test("several are selected and dismissed together, or all from one reporter, and come back with Undo", async ({ page }) => {
  const app = await project("flood");
  const keys: string[] = [];
  for (let i = 0; i < 40; i++) keys.push((await app.file(i % 4 === 0 ? `Backup ${i} is late` : `Checkout step ${i} took over two seconds`, { reporter: i % 4 === 0 ? "backup script" : "nightly-check" })).key);
  let sent = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") sent++;
  });
  await page.goto(`${base}/${app.key}/issues`);
  const bar = page.getByRole("group", { name: "Dismiss several issues" });
  const box = (key: string) => page.getByRole("checkbox", { name: `Select ${key}`, exact: true });
  const all = bar.getByRole("checkbox", { name: "Select all" });
  const rows = page.locator("[data-issue]");
  const tab = page.getByRole("button", { name: /^Open \d/ });
  await expect(bar.getByRole("button", { name: "Dismiss" })).toBeDisabled();

  // By keyboard: two of them, dismissed, and undone.
  await box(keys[39]!).focus();
  await page.keyboard.press("Space");
  await box(keys[3]!).focus();
  await page.keyboard.press("Space");
  await expect(all).toHaveJSProperty("indeterminate", true);
  // Far down the list, the bar is still there, and the row that has the focus is not under it.
  await expect(bar).toBeInViewport({ ratio: 1 });
  await expect(box(keys[3]!)).toBeInViewport({ ratio: 1 });
  await shots(page, "selected", () => bar.scrollIntoViewIfNeeded());
  await bar.getByRole("button", { name: "Dismiss 2" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Dismissed 2 issues." })).toBeFocused();
  await expect(tab).toHaveText(/38/);
  expect(sent).toBe(1);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Reopened 2 issues." })).toBeFocused();
  await expect(box(keys[3]!)).not.toBeChecked();
  await expect(tab).toHaveText(/40/);

  // One reporter's. One accepted elsewhere meanwhile is selected no more; a report that comes in is not selected.
  await bar.getByRole("combobox").selectOption({ label: "backup script (10)" });
  await expect(bar.getByRole("button", { name: "Dismiss 10" })).toBeEnabled();
  // The line above, emptied by that, had the focus: nothing is left to draw a ring around.
  const line = page.locator(".st-planning > [role=status]");
  await expect(line).toBeFocused();
  await expect(line).toHaveCSS("outline-style", "none");
  await api("POST", `/issues/${keys[0]}/triage`, { action: "accept" });
  await expect(bar.getByRole("button", { name: "Dismiss 9" })).toBeEnabled();
  await app.file("Backup is gone", { reporter: "backup script" });
  await expect(tab).toHaveText(/40/);
  await shots(page, "reporter");
  await bar.getByRole("button", { name: "Dismiss 9" }).click();
  await expect(rows).toHaveCount(31);
  await shots(page, "dismissed");
  // One of them decided otherwise meanwhile is left as it is.
  await api("POST", `/issues/${keys[4]}/triage`, { action: "reopen" });
  await api("POST", `/issues/${keys[4]}/triage`, { action: "accept" });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Reopened 8 issues. One was left" })).toBeVisible();

  // An open one among them closes with the rest.
  await page.locator(`[data-issue="${keys[39]}"]`).getByRole("button", { expanded: false }).click();
  await all.check();
  await bar.getByRole("button", { name: "Dismiss 39" }).click();
  await expect(page.getByText("No open issues.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${app.key}/issues$`));
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(39);
  await expect(all).not.toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".slate-page, .st-planning")].every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
});

test("a selected issue closed and opened again elsewhere is not selected any more", async ({ page }) => {
  const app = await project("again");
  const [slow, fast, kept] = [await app.file("Closed for a while"), await app.file("Closed for a moment"), await app.file("Never closed")];
  await app.file("Not selected");
  await page.goto(`${base}/${app.key}/issues`);
  const bar = page.getByRole("group", { name: "Dismiss several issues" });
  const box = (key: string) => page.getByRole("checkbox", { name: `Select ${key}`, exact: true });
  for (const { key } of [slow, fast, kept]) await box(key).check();
  const triage = (id: string, action: string) => api("POST", `/issues/${id}/triage`, { action });
  await triage(slow.id, "dismiss");
  await expect(box(slow.key)).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Dismiss 2" })).toBeEnabled();
  await triage(slow.id, "reopen");
  await expect(box(slow.key)).not.toBeChecked();
  // So soon that the page may never have seen it closed.
  await triage(fast.id, "dismiss");
  await triage(fast.id, "reopen");
  await expect(box(fast.key)).not.toBeChecked();
  await expect(box(kept.key)).toBeChecked();
  await bar.getByRole("button", { name: "Dismiss 1" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(box(kept.key)).not.toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 700 }]) {
  test(`going up the list by keyboard, at ${viewport.width} px, no focus is under the bar`, async ({ page }) => {
    const app = await project(`up ${viewport.width}`);
    for (let i = 0; i < 40; i++) await app.file(`Checkout step ${i} took over two seconds`, { reporter: i % 2 ? "nightly-check" : "backup script" });
    await page.setViewportSize(viewport);
    await page.goto(`${base}/${app.key}/issues`);
    const bar = page.getByRole("group", { name: "Dismiss several issues" });
    await page.locator("[data-issue]").last().getByRole("button").focus();
    const under: string[] = [];
    for (let i = 0; i < 79; i++) {
      await page.keyboard.press("Shift+Tab");
      const at = await page.evaluate(() => {
        const el = document.activeElement!;
        return { row: el.closest("[data-issue]")?.getAttribute("data-issue") ?? null, top: el.getBoundingClientRect().top };
      });
      expect(at.row).not.toBeNull();
      const { y, height } = (await bar.boundingBox())!;
      if (at.top < y + height) under.push(`${at.row}: ${at.top} < ${y + height}`);
    }
    expect(under).toEqual([]);
  });
}

test("the personal space has no Issues page", async ({ page }) => {
  const { project: space } = await api<{ project: Made }>("POST", "/personal");
  await page.goto(`${base}/${space.key}/issues`);
  await expect(page).toHaveURL(new RegExp(`/${space.key}/artifacts$`));
  await expect(page.getByRole("button", { name: /^Issues/ })).toHaveCount(0);
});
