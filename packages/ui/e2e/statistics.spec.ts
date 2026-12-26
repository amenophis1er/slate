/**
 * Statistics against the built server (`pnpm -r build` first): each figure opens the items behind it, a new project
 * has none, and the ones of several projects lead to each. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";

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

interface Made {
  id: string;
  key: string;
}

async function api<T = Made>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of [["wide", { width: 1440, height: 900 }], ["narrow", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(viewport);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${scheme}.png`), fullPage: false });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

let storefront: Made;
let till: Made;
let fresh: Made;
const DAY = 86_400_000;

/** Items as weeks of work leave them: `ago` in days, for when each was made, started and finished. */
// None is made before the twelve weeks begin: that is 77 days ago at the latest, on a Monday.
const WORK: { title: string; made: number; started?: number; done?: number; status?: string; priority?: number; tags?: string[]; milestone?: string; touched?: number }[] = [
  { title: "Product pages", made: 76, started: 74, done: 66, tags: ["pages"] },
  { title: "Basket", made: 75, started: 65, done: 58, tags: ["pages"] },
  { title: "Search the catalogue", made: 74, started: 57, done: 40, tags: ["search"] },
  { title: "Sign in with a link", made: 70, started: 50, done: 47, tags: ["accounts"] },
  { title: "Order confirmation mail", made: 60, started: 44, done: 41, tags: ["mail"] },
  { title: "Import last year's orders", made: 55, started: 38, done: 31, tags: ["orders"] },
  { title: "Stock per shop", made: 48, started: 30, done: 24, tags: ["stock"] },
  { title: "Gift cards", made: 40, started: 22, done: 13, tags: ["orders"] },
  { title: "Faster first load", made: 33, started: 12, done: 9, tags: ["pages"] },
  { title: "Refund an order", made: 20, started: 8, done: 3, tags: ["orders"] },
  { title: "Address book", made: 18, started: 4, done: 1, tags: ["accounts"] },
  { title: "Pay with a wallet", made: 45, started: 19, touched: 17, status: "in_motion", priority: 3, tags: ["orders"], milestone: "Spring" },
  { title: "Delivery slots", made: 27, started: 2, touched: 1, status: "in_motion", priority: 2, tags: ["orders"], milestone: "Spring" },
  { title: "Reviews on product pages, with the pictures customers send and a way to report one", made: 15, started: 6, touched: 1, status: "to_test", tags: ["pages"], milestone: "Spring" },
  { title: "Invoices as PDF", made: 9, started: 5, touched: 2, status: "to_test", priority: 2, tags: ["orders"], milestone: "Spring" },
  { title: "Loyalty points", made: 75, touched: 60, priority: 1, tags: ["accounts"], milestone: "Summer" },
  { title: "Wish list", made: 62, touched: 40, tags: ["accounts"], milestone: "Summer" },
  { title: "Subscriptions", made: 36, touched: 30, priority: 1, tags: ["orders"], milestone: "Summer" },
  { title: "Dark mode", made: 12, touched: 12, tags: ["pages"] },
  { title: "Tell a friend", made: 4, touched: 4, tags: ["mail"] },
];
const keys: Record<string, Made> = {};

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-stats-")));
  for (const name of ["storefront", "till", "fresh"]) mkdirSync(path.join(home, "ws", name), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), SLATE_NO_UPDATE_CHECK: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then(async (r) => ((await r.json()) as { pid: number }).pid === server.pid, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const { id: workspaceId } = await api("POST", "/workspaces", { name: "studio", rootPath: path.join(home, "ws") });
  const project = (name: string) => api("POST", "/projects", { workspaceId, name, path: path.join(home, "ws", name) });
  [storefront, till, fresh] = [await project("storefront"), await project("till"), await project("fresh")];
  for (const w of WORK) {
    const item = await api("POST", "/items", { projectId: storefront.id, title: w.title, ...(w.tags ? { tags: w.tags } : {}), ...(w.priority ? { priority: w.priority } : {}), ...(w.milestone ? { milestone: w.milestone } : {}) });
    keys[w.title] = item;
    if (w.started) await api("POST", `/items/${item.id}/move`, { status: "in_motion" });
    if (w.status === "to_test") await api("POST", `/items/${item.id}/move`, { status: "to_test" });
    if (w.done !== undefined) await api("POST", `/items/${item.id}/move`, { status: "done" });
  }
  const block = (from: string, to: string) => api("POST", `/items/${keys[from]!.id}/links`, { toId: keys[to]!.id, kind: "blocks" });
  await block("Pay with a wallet", "Subscriptions");
  await block("Subscriptions", "Loyalty points");
  await block("Dark mode", "Tell a friend");
  await api("POST", "/items", { projectId: till.id, title: "Print receipts", status: "to_test" });

  // Time as it would have passed. Nothing else writes meanwhile, and the server keeps no copy of these.
  const db = new DatabaseSync(path.join(home, "data", "slate.db"));
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
  for (const w of WORK) {
    const { id } = keys[w.title]!;
    db.prepare("UPDATE items SET created_at = ?, updated_at = ?, completed_at = ? WHERE id = ?").run(at(w.made), at(w.done ?? w.touched ?? w.made), w.done === undefined ? null : at(w.done), id);
    const moves = db.prepare("SELECT id FROM item_moves WHERE item_id = ? ORDER BY id").all(id) as { id: number }[];
    const times = [w.made, w.started, w.done ?? (w.started ? w.started / 2 : undefined)];
    moves.forEach((m, i) => db.prepare("UPDATE item_moves SET at = ? WHERE id = ?").run(at(times[i]!), m.id));
  }
  // Made before moves were recorded, and not moved since.
  db.prepare("DELETE FROM item_moves WHERE item_id = ?").run(keys["Product pages"]!.id);
  db.close();
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("each figure opens the items behind it, and an item opens beside them", async ({ page }) => {
  await page.goto(`${base}/${storefront.key}`);
  await page.getByRole("button", { name: "Statistics" }).click();
  await expect(page).toHaveURL(`${base}/${storefront.key}/statistics`);
  await expect(page.getByText("storefront · 9 open, 11 done")).toBeVisible();
  const now = page.getByRole("region", { name: "Right now" });
  await expect(now.getByRole("button", { name: /^Ready to check 2/ })).toBeVisible();
  await expect(now.getByRole("button", { name: /^Stuck 1/ })).toBeVisible();
  await expect(now.getByRole("button", { name: /^Blocked 3/ })).toBeVisible();
  await expect(now.getByRole("button", { name: /^Untouched 4/ })).toBeVisible();
  await shots(page, "project");

  await now.getByRole("button", { name: /^Untouched 4/ }).click();
  await expect(now.getByRole("listitem")).toHaveText([/Loyalty points.*untouched for 60 days/, /Wish list/, /Subscriptions/, /Pay with a wallet.*untouched for 17 days/]);
  await shots(page, "picked");
  await now.getByRole("listitem").nth(3).getByRole("button").click();
  await expect(page).toHaveURL(`${base}/${storefront.key}/statistics?item=${keys["Pay with a wallet"]!.key}`);
  await expect(page.getByRole("region", { name: "Time in each column" })).toContainText(/Backlog26 days.*In motion19 days so far/);
  await shots(page, "drawer");
  await page.keyboard.press("Escape");
  await now.getByRole("button", { name: /^Untouched 4/ }).click();
  await expect(now.getByRole("listitem")).toHaveCount(0);

  const waited = page.getByRole("region", { name: "What the most items wait for" });
  await waited.getByRole("button", { name: /Waiting for .*Pay with a wallet: 2 items/ }).click();
  await expect(waited.getByRole("listitem").filter({ hasText: "Subscriptions" }).last()).toBeVisible();

  // Its history was not recorded: it is counted from made to done, and not from its start.
  const long = page.getByRole("region", { name: "How long it takes" });
  await expect(long.getByRole("button", { name: /From made to done/ })).toContainText("Half of 11 items");
  await expect(long.getByRole("button", { name: /From started to done/ })).toContainText("Half of 10 items");
  await long.getByRole("button", { name: /From started to done/ }).click();
  await expect(long.getByRole("group", { name: "Items behind the figure" }).getByRole("listitem").first()).toContainText(/Search the catalogue.*17 days/);

  await long.scrollIntoViewIfNeeded();
  await shots(page, "middle");
  await page.getByRole("region", { name: "Open, by tag" }).scrollIntoViewIfNeeded();
  await shots(page, "bottom");
});

test("a week says its numbers by pointer, by keyboard and in a table, and opens its items", async ({ page }) => {
  await page.goto(`${base}/${storefront.key}/statistics`);
  const weeks = page.getByRole("region", { name: "Week by week" });
  const last = weeks.getByRole("button", { name: /so far/ }).first();
  await last.hover();
  await expect(last.getByText(/\d+ finished/)).toBeVisible();
  await shots(page, "week");
  // The week before: on a Monday this one may have nothing yet.
  await weeks.getByRole("figure").first().getByRole("button").nth(-2).press("Enter");
  await expect(weeks.getByRole("group", { name: "Items behind the figure" }).getByRole("listitem").first()).toBeVisible();
  await weeks.getByText("Show as a table").click();
  const rows = weeks.getByRole("row");
  const cells = await rows.locator("td").allInnerTexts();
  const sum = (column: number) => cells.filter((_, i) => i % 3 === column).reduce((n, c) => n + Number(c), 0);
  expect([sum(0), sum(1), cells.at(-1)]).toEqual([20, 11, "9"]);
});

test("figures follow the board, and a new project has none", async ({ page }) => {
  await page.goto(`${base}/${fresh.key}/statistics`);
  await expect(page.getByText("No items yet.")).toBeVisible();
  await shots(page, "new");
  await api("POST", "/items", { projectId: fresh.id, title: "First thing" });
  await expect(page.getByText("fresh · 1 open, 0 done")).toBeVisible();
  await expect(page.getByText("Nothing waits for you, is blocked or lies untouched.")).toBeVisible();
  await expect(page.getByRole("region", { name: "How long it takes" })).toContainText("No item was finished in these weeks.");
  await shots(page, "first");

  // One week is as wide as its chart: what it says stays on a phone's page.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const week of await page.getByRole("region", { name: "Week by week" }).getByRole("button", { name: /so far/ }).all()) {
    await week.hover();
    const tip = (await week.getByText(/\d+ finished/).boundingBox())!;
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(390);
  }
});

test("an open list says what its figure says while the board changes, and gives the focus back", async ({ page }) => {
  await page.goto(`${base}/${till.key}/statistics`);
  const now = page.getByRole("region", { name: "Right now" });
  const figure = now.getByRole("button", { name: /^Ready to check/ });
  const list = now.getByRole("group", { name: "Items behind the figure" });
  await figure.click();
  await expect(list.getByRole("listitem")).toHaveText([/Print receipts/]);
  const { id } = await api("POST", "/items", { projectId: till.id, title: "Count the cash", status: "to_test" });
  await expect(figure).toContainText("2");
  await expect(list.getByRole("listitem")).toHaveText([/Print receipts/, /Count the cash/]);
  await list.getByRole("button", { name: "Close the list" }).click();
  await expect(list).toHaveCount(0);
  await expect(figure).toBeFocused();
  await figure.press("Enter");
  await api("DELETE", `/items/${id}`);
  await expect(list.getByRole("listitem")).toHaveText([/Print receipts/]);

  // Two columns of one name are two figures.
  const statuses = await api<{ key: string; label: string; kind: string; isDefault: boolean }[]>("GET", `/projects/${till.id}/statuses`);
  await api("PUT", `/projects/${till.id}/statuses`, { statuses: statuses.map(({ key, label, kind, isDefault }) => ({ key, label: key === "to_test" ? "In motion" : label, kind, isDefault })) });
  await api("POST", "/items", { projectId: till.id, title: "Open the drawer", status: "in_motion" });
  const columns = page.getByRole("region", { name: "Open, by column" });
  await columns.getByRole("button", { name: "In motion: 1 item" }).last().click();
  await expect(columns.getByRole("group", { name: "Items behind the figure" }).getByRole("listitem")).toHaveText([/Print receipts/]);
  await expect(columns.getByRole("button", { expanded: true })).toHaveCount(1);
});

test("the projects together, from Home, lead to each one's own", async ({ page }) => {
  await page.goto(base);
  await page.getByRole("button", { name: "Statistics" }).click();
  await expect(page).toHaveURL(`${base}/statistics`);
  await expect(page.getByRole("region", { name: "Right now" }).getByRole("button", { name: /^Ready to check 3/ })).toBeVisible();
  await shots(page, "all");
  const table = page.getByRole("region", { name: "By project" });
  await table.scrollIntoViewIfNeeded();
  await shots(page, "all-projects");
  await table.getByRole("button", { name: "till: ready to check, 1" }).click();
  await expect(table.getByRole("listitem")).toContainText(["Print receipts"]);
  await table.getByRole("button", { name: "till", exact: true }).click();
  await expect(page).toHaveURL(`${base}/${till.key}/statistics`);
  await page.getByRole("button", { name: "All projects" }).click();
  await expect(page).toHaveURL(`${base}/`);
});

test("nothing is wider than a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const where of [`${storefront.key}/statistics`, "statistics"]) {
    await page.goto(`${base}/${where}`);
    await expect(page.getByRole("region", { name: "Right now" })).toBeVisible();
    expect(await page.evaluate(() => document.querySelector(".slate-page")!.scrollWidth - document.querySelector(".slate-page")!.clientWidth)).toBeLessThanOrEqual(0);
  }
});
