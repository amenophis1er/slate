/**
 * Boots the built server (`pnpm -r build` first) with a temporary ROADBOARD_HOME on a free port,
 * seeds it over REST and drives the UI in Chromium. Run with `pnpm --filter @roadboard/ui e2e`;
 * once per machine: `pnpm dlx playwright install chromium`.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
let server: ChildProcess;
let home: string;
let base: string;
let projectId: string;
const ids: Record<string, string> = {};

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
const statusOf = async (id: string) => (await api<{ status: string }>("GET", `/items/${id}`)).status;
const columnOf = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`).evaluate((el) => el.closest<HTMLElement>("[data-column]")?.dataset.column);

test.beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "roadboard-e2e-"));
  const repo = path.join(home, "ws", "app");
  mkdirSync(repo, { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, ROADBOARD_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: repo })).id;
  const seed: [string, string, string][] = [["drag", "Drag me", "backlog"], ["agent", "Moved by an agent", "backlog"], ["planned", "Already planned", "planned"]];
  for (const [key, title, status] of seed) {
    ids[key] = (await api<{ id: string }>("POST", "/items", { projectId, title, status })).id;
  }
  const lib = path.join(home, "work", "lib");
  mkdirSync(lib, { recursive: true });
  const work = await api<{ id: string }>("POST", "/workspaces", { name: "work", rootPath: path.join(home, "work") });
  ids.lib = (await api<{ id: string }>("POST", "/projects", { workspaceId: work.id, name: "lib", path: lib })).id;
  await api("POST", "/items", { projectId: ids.lib, title: "Ship the lib", status: "in_motion" });
  const tags = ["prod", "sip", "waiting-on-amen", "tracker-15", "carrier", "failover", "rtp", "codec-negotiation", "ivr", "on-call"];
  ids.wide = (
    await api<{ id: string }>("POST", "/items", {
      projectId,
      status: "to_test",
      title: "Failover route when the primary carrier drops registrations for more than thirty seconds at a time",
      milestone: "Production push",
      tags,
      refs: [{ type: "url", target: "https://example.com/runbook" }],
    })
  ).id;
  ids.arrow = (
    await api<{ id: string }>("POST", "/items", {
      projectId,
      status: "planned",
      title: "Ask IT: DID 9998771920 → Customer Service Queue on both AVA trunks",
      refs: [{ type: "url", target: "https://example.com/very/long/path/that/keeps/going/and/going/until/it/is/wider/than/the/drawer/body" }],
    })
  ).id;
  // A link to the long-titled item puts a single-line title in the drawer's Blocks list.
  await api("POST", `/items/${ids.arrow}/links`, { toId: ids.wide, kind: "blocks" });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}`);
  await page.waitForSelector("[data-card-id]");
});

test("board renders the workflow columns", async ({ page }) => {
  const columns = await page.locator("[data-column]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));
  expect(columns).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
  await expect(page.locator('[data-column="backlog"] [data-card-id]')).toHaveCount(2);
});

test("a card with a long milestone and ten tags stays inside its column", async ({ page }) => {
  const card = page.locator(`[data-card-id="${ids.wide}"]`);
  const { width, inner, metaLines, titleLines } = await card.evaluate((el: HTMLElement) => {
    const column = el.closest<HTMLElement>("[data-column]")!;
    const cs = getComputedStyle(column);
    const meta = el.querySelector<HTMLElement>("[class*=meta]")!;
    const title = el.querySelector<HTMLElement>("[class*=title]")!;
    const line = (e: HTMLElement) => parseFloat(getComputedStyle(e).lineHeight);
    return {
      width: el.offsetWidth,
      inner: column.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      metaLines: Math.round(meta.clientHeight / line(meta.querySelector<HTMLElement>("[class*=tags]")!)),
      titleLines: Math.round(title.clientHeight / line(title)),
    };
  });
  expect(width).toBeLessThanOrEqual(inner);
  expect(metaLines).toBe(1);
  expect(titleLines).toBe(2);
  await page.goto(`${base}/?project=${projectId}&view=roadmap`);
  const view = page.locator("main > div");
  await expect(page.getByRole("button", { name: /Failover route/ })).toBeVisible();
  expect(await view.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("the drawer never scrolls sideways with long single-line refs and links", async ({ page }) => {
  // Refs and link rows are one no-wrap line each; their min-content must not widen the body's grid track.
  for (const id of [ids.arrow, ids.wide]) {
    await page.locator(`[data-card-id="${id}"]`).click();
    const body = page.locator("aside[aria-label=Item] [class*=body]");
    await expect(body).toBeVisible();
    const { sw, cw } = await body.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(sw, `item ${id} overflows by ${sw - cw}px`).toBeLessThanOrEqual(cw);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
  }
});

test("dragging a card to another column persists", async ({ page }) => {
  const from = (await page.locator(`[data-card-id="${ids.drag}"]`).boundingBox())!;
  const to = (await page.locator(`[data-column="planned"] [data-card-id]`).first().boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 15);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 25, { steps: 5 });
  await page.mouse.move(to.x + 40, to.y + to.height + 10, { steps: 15 });
  await page.mouse.up();
  await expect.poll(() => statusOf(ids.drag!)).toBe("planned");
  await page.reload();
  await expect.poll(() => columnOf(page, ids.drag!)).toBe("planned");
});

test("n creates an item at the top of the default column", async ({ page }) => {
  await page.keyboard.press("n");
  await page.keyboard.type("Typed with n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-column="backlog"] [data-card-id]').first()).toHaveText(/Typed with n/);
  const board = await api<{ columns: { items: { title: string }[] }[] }>("GET", `/projects/${projectId}/board`);
  expect(board.columns[0]!.items[0]!.title).toBe("Typed with n");
});

test("Cmd/Ctrl+K opens the palette and switches the view", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("roadmap");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/view=roadmap/);
});

test("a move_item over MCP updates the open page", async ({ page }) => {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "move_item", arguments: { item_id: ids.agent, status: "in_motion" } } }),
  });
  expect(res.ok).toBe(true);
  await expect.poll(() => columnOf(page, ids.agent!), { timeout: 5000 }).toBe("in_motion");
});

test("Home lists every workspace and a project row opens its board", async ({ page }) => {
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page).toHaveURL(`${base}/`);
  const sections = page.locator("main section[id^=home-]");
  await expect(sections).toHaveCount(2);
  await expect(sections.locator("h2")).toHaveText(["e2e", "work"]);
  const row = page.locator(`[data-project-id="${ids.lib}"]`);
  await expect(row).toContainText("Ship the lib");
  await expect(row.getByLabel("in motion")).toHaveText("1");
  await api("POST", "/items", { projectId: ids.lib, title: "Arrives live", status: "in_motion" });
  await expect(row.getByLabel("in motion")).toHaveText("2");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`project=${ids.lib}`));
  await expect(page.locator('[data-column="in_motion"] [data-card-id]')).toHaveText(["Ship the lib", "Arrives live"]);
});
