/**
 * Boots the built server (`pnpm -r build` first) with a temporary SLATE_HOME on a free port,
 * seeds it over REST and drives the UI in Chromium. Run with `pnpm --filter @slate/ui e2e`;
 * once per machine: `pnpm dlx playwright install chromium`.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
// Fixture commits are made with the git binary from the test; the server reads them in-process.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Ada Tester",
  GIT_AUTHOR_EMAIL: "ada@example.invalid",
  GIT_COMMITTER_NAME: "Ada Tester",
  GIT_COMMITTER_EMAIL: "ada@example.invalid",
};
let tick = 0;
function gitCommit(dir: string, message: string): string {
  const git = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: dir, env: GIT_ENV, encoding: "utf8" }).trim();
  tick++;
  writeFileSync(path.join(dir, "f.txt"), String(tick));
  git("add", "f.txt");
  const date = new Date(Date.UTC(2026, 8, 1 + tick, 12)).toISOString();
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message], { cwd: dir, env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  return git("rev-parse", "HEAD");
}

const statusOf = async (id: string) => (await api<{ status: string }>("GET", `/items/${id}`)).status;
const columnOf = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`).evaluate((el) => el.closest<HTMLElement>("[data-column]")?.dataset.column);

test.beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "slate-e2e-"));
  const repo = path.join(home, "ws", "app");
  mkdirSync(repo, { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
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
  await page.goto(`${base}/?project=${projectId}&view=board`);
  await page.waitForSelector("[data-card-id]");
});

test("board renders the workflow columns", async ({ page }) => {
  const columns = await page.locator("[data-column]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));
  expect(columns).toEqual(["backlog", "planned", "in_motion", "to_test", "done"]);
  await expect(page.locator('[data-column="backlog"] [data-card-id]')).toHaveCount(2);
});

test("each Kanban lane runs the full height and scrolls its own cards, the header fixed; Done is open like the rest", async ({ page }) => {
  const dir = path.join(home, "work", "long");
  mkdirSync(dir, { recursive: true });
  const work = (await api<{ id: string; name: string }[]>("GET", "/workspaces")).find((w) => w.name === "work")!;
  const long = await api<{ id: string }>("POST", "/projects", { workspaceId: work.id, name: "long", path: dir });
  for (let i = 1; i <= 30; i++) await api("POST", "/items", { projectId: long.id, title: `Shipped ${i}`, status: "done" });
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`${base}/?project=${long.id}&view=board`);
  const done = page.locator('[data-column="done"]');
  await expect(done.locator("[data-card-id]")).toHaveCount(30);
  const view = await page.evaluate(() => {
    const column = (k: string) => document.querySelector<HTMLElement>(`[data-column="${k}"]`)!.getBoundingClientRect();
    const scroller = document.querySelector<HTMLElement>('[data-column="done"] [data-card-id]')!.parentElement!;
    const main = document.querySelector("main")!.getBoundingClientRect();
    return { backlog: column("backlog").height, done: column("done").height, bottom: column("done").bottom, main: main.bottom, scrolls: scroller.scrollHeight > scroller.clientHeight };
  });
  // Empty or full, every column is as tall as the view, and none runs past it.
  expect(Math.abs(view.backlog - view.done)).toBeLessThan(2);
  expect(view.bottom).toBeLessThanOrEqual(view.main);
  expect(view.scrolls).toBe(true);
  // Scrolling the cards keeps the header where it was.
  const header = done.locator(".st-lane-header");
  const before = (await header.boundingBox())!.y;
  await done.locator("[data-card-id]").nth(5).hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => done.locator("[data-card-id]").first().evaluate((el) => el.parentElement!.scrollTop)).toBeGreaterThan(0);
  expect((await header.boundingBox())!.y).toBe(before);
  await expect(page.locator("[data-column]").getByRole("button", { name: /Collapse|Expand/ })).toHaveCount(0);
});

test("a card with a long milestone and ten tags stays inside its lane", async ({ page }) => {
  const card = page.locator(`[data-card-id="${ids.wide}"]`);
  await expect(card).toContainText("prod +9");
  await expect(card).toContainText("Production push");
  const { width, inner, overflow, metaLines } = await card.evaluate((el: HTMLElement) => {
    const lane = el.closest<HTMLElement>("[data-column]")!;
    const cs = getComputedStyle(lane);
    const meta = el.querySelector<HTMLElement>(".st-item-meta")!;
    return {
      width: el.offsetWidth,
      inner: lane.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      overflow: el.scrollWidth - el.clientWidth,
      metaLines: Math.round(meta.clientHeight / parseFloat(getComputedStyle(meta).lineHeight)),
    };
  });
  expect(width).toBeLessThanOrEqual(inner);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(metaLines).toBe(1);
  await page.goto(`${base}/?project=${projectId}&view=roadmap`);
  await expect(page.getByRole("button", { name: /Failover route/ })).toBeVisible();
  for (const el of await page.locator("main > div").all()) {
    const { name, sw, cw } = await el.evaluate((e) => ({ name: e.className, sw: e.scrollWidth, cw: e.clientWidth }));
    expect(sw, `${name} overflows by ${sw - cw}px`).toBeLessThanOrEqual(cw);
  }
});

test("the drawer never scrolls sideways with long single-line refs and links", async ({ page }) => {
  // Refs and link rows are one no-wrap line each; their min-content must not widen the body's grid track.
  for (const id of [ids.arrow, ids.wide]) {
    await page.locator(`[data-card-id="${id}"]`).click();
    const body = page.locator("aside[aria-label=Item] .st-item-scroll");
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

/** A project of its own in the "work" workspace, so a test that moves items leaves the shared board alone. */
async function ownProject(name: string, items: [string, string, Record<string, unknown>?][]): Promise<{ id: string; items: string[] }> {
  const dir = path.join(home, "work", name);
  mkdirSync(dir, { recursive: true });
  const work = (await api<{ id: string; name: string }[]>("GET", "/workspaces")).find((w) => w.name === "work")!;
  const id = (await api<{ id: string }>("POST", "/projects", { workspaceId: work.id, name, path: dir })).id;
  const made: string[] = [];
  for (const [title, status, extra] of items) made.push((await api<{ id: string }>("POST", "/items", { projectId: id, title, status, ...extra })).id);
  return { id, items: made };
}

test("List groups rows by lane and drags between them; Table sorts and changes status", async ({ page }) => {
  const own = await ownProject("views", [
    ["Alpha", "backlog"],
    ["Bravo", "backlog", { priority: 3 }],
    ["Charlie", "planned"],
  ]);
  const [alpha, bravo, charlie] = own.items as [string, string, string];
  await page.goto(`${base}/?project=${own.id}&view=board`);
  const views = page.getByRole("group", { name: "Board view" });
  await views.getByRole("button", { name: "List" }).click();
  await expect(views.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-column="backlog"] [data-card-id]')).toHaveCount(2);
  // Lanes stack in List: Planned is under Backlog.
  const backlog = (await page.locator('[data-column="backlog"]').boundingBox())!;
  const planned = (await page.locator('[data-column="planned"]').boundingBox())!;
  expect(planned.y).toBeGreaterThan(backlog.y + backlog.height - 1);
  // Drag Alpha below Charlie, into Planned.
  const from = (await page.locator(`[data-card-id="${alpha}"]`).boundingBox())!;
  const to = (await page.locator(`[data-card-id="${charlie}"]`).boundingBox())!;
  await page.mouse.move(from.x + 200, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 210, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + 200, to.y + to.height - 2, { steps: 15 });
  await page.mouse.up();
  await expect.poll(() => statusOf(alpha)).toBe("planned");
  await expect.poll(() => page.locator('[data-column="planned"] [data-card-id]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.cardId))).toEqual([charlie, alpha]);
  // dnd-kit takes no click in the 50 ms after a drop.
  await page.waitForTimeout(200);

  await views.getByRole("button", { name: "Table" }).click();
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  // Sorted by status first: Backlog (Bravo), then Planned (Charlie, Alpha by key).
  await expect(rows.first()).toContainText("Bravo");
  await page.getByRole("button", { name: /^Priority/ }).click();
  await expect(page.locator("th", { hasText: "Priority" })).toHaveAttribute("aria-sort", "ascending");
  await expect(rows.first()).toContainText("High");
  await page.getByRole("combobox", { name: /Status for .*-2$/ }).selectOption({ label: "Done" });
  await expect.poll(() => statusOf(bravo)).toBe("done");
});

test("the search, the Blocked toggle and the milestone narrow the board, with an empty state to clear them", async ({ page }) => {
  const own = await ownProject("filters", [
    ["Write the release notes", "backlog", { tags: ["docs"] }],
    ["Ship the release", "planned"],
  ]);
  const [notes, ship] = own.items as [string, string];
  await api("POST", `/items/${notes}/links`, { toId: ship, kind: "blocks" });
  await page.goto(`${base}/?project=${own.id}&view=board`);
  await expect(page.locator("[data-card-id]")).toHaveCount(2);
  const blockedCard = page.locator(`[data-card-id="${ship}"]`);
  await expect(blockedCard.locator(".st-blocker")).toContainText(/Waiting on [A-Z]+-1/);
  await expect(page.locator(".st-board-toolbar").getByText("2 items")).toBeVisible();

  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Find an item" })).toBeFocused();
  await page.keyboard.type("docs");
  await expect(page.locator("[data-card-id]")).toHaveCount(1);
  await expect(page.locator(`[data-card-id="${notes}"]`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-card-id]")).toHaveCount(2);

  const toggle = page.getByRole("button", { name: "Blocked · 1" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-card-id]")).toHaveCount(1);
  await expect(blockedCard).toBeVisible();

  await page.getByRole("searchbox", { name: "Find an item" }).fill("nothing like this");
  await expect(page.getByText("No matching items")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator("[data-card-id]")).toHaveCount(2);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
});

test("j and k walk the cards, a number moves the selected one to that lane", async ({ page }) => {
  const own = await ownProject("keys", [
    ["First", "backlog"],
    ["Second", "backlog"],
  ]);
  const [first, second] = own.items as [string, string];
  await page.goto(`${base}/?project=${own.id}&view=board`);
  await expect(page.locator("[data-card-id]")).toHaveCount(2);
  await page.keyboard.press("j");
  await expect(page.locator(`[data-card-id="${first}"]`)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("j");
  await expect(page.locator(`[data-card-id="${second}"]`)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("3");
  await expect.poll(() => statusOf(second)).toBe("in_motion");
  await expect.poll(() => columnOf(page, second)).toBe("in_motion");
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
  const palette = page.getByRole("dialog", { name: "Search and commands" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("roadmap");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/\/[A-Z]{2,5}\/roadmap$/);

  // Items come from the server's search; Escape closes the palette.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Already planned");
  const found = palette.getByRole("option", { name: /Already planned/ });
  await expect(found).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Already planned");
  await palette.getByRole("button", { name: "Items" }).click();
  const results = palette.getByRole("listbox", { name: "Results" }).getByRole("option");
  await expect(results.first()).toContainText("Already planned");
  await expect(results.filter({ hasText: /^Switch to/ })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Item" })).toContainText("Already planned");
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

test("Home lists every project with what needs you, narrows by tab and filter, and a line opens its overview", async ({ page }) => {
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page).toHaveURL(`${base}/`);
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  const app = page.locator(`[data-project-id="${projectId}"]`);
  const line = page.locator(`[data-project-id="${ids.lib}"]`);
  await expect(app).toContainText("1 to check");
  await expect(line).toContainText("lib");
  await expect(line).toContainText("work");
  await expect(line).toContainText("Ship the lib");
  await expect(line.getByText(/^\d+ in motion$/)).toHaveText("1 in motion");
  await api("POST", "/items", { projectId: ids.lib, title: "Arrives live", status: "in_motion" });
  await expect(line.getByText(/^\d+ in motion$/)).toHaveText("2 in motion");

  // "Needs you" keeps the projects with something to check or blocked; the filter finds a project by name.
  const filters = page.getByRole("group", { name: "Project filters" });
  await filters.getByRole("button", { name: /^Needs you/ }).click();
  await expect(app).toBeVisible();
  await expect(line).toHaveCount(0);
  await filters.getByRole("button", { name: /^All/ }).click();
  await page.getByRole("searchbox", { name: "Find a project" }).fill("lib");
  await expect(app).toHaveCount(0);
  await expect(line).toBeVisible();

  await line.click();
  await expect(page).toHaveURL(/\/[A-Z]{2,5}$/);
  await expect(page.getByRole("region", { name: /^In motion/ }).getByRole("listitem")).toHaveText([/Ship the lib/, /Arrives live/]);
});

test("every tab follows through one stream, past the six a browser keeps open, and another takes over when it closes", async ({ context }) => {
  test.setTimeout(60_000);
  const project = await freshProject();
  const streams: string[] = [];
  context.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/events") streams.push(r.url());
  });
  const tabs = [];
  for (let i = 0; i < 8; i++) {
    const tab = await context.newPage();
    await tab.goto(`${base}/?project=${project}&view=board`);
    await expect(tab.getByText("No items yet")).toBeVisible();
    tabs.push(tab);
  }
  // None of the eight opened a stream: the test's first page, opened before them, holds the one there is.
  expect(streams).toEqual([]);
  const first = await api<{ id: string }>("POST", "/items", { projectId: project, title: "Seen by every tab" });
  for (const tab of tabs) await expect(tab.locator(`[data-card-id="${first.id}"]`)).toBeVisible();

  // The tabs that held the stream, or waited first for it, close: one left takes it over and catches up.
  for (const p of context.pages().slice(0, -2)) await p.close();
  const second = await api<{ id: string }>("POST", "/items", { projectId: project, title: "Seen after the holder closed" });
  for (const tab of context.pages()) await expect(tab.locator(`[data-card-id="${second.id}"]`)).toBeVisible({ timeout: 8000 });
  // (Each tab that held it on the way may have opened one before it closed.)
  expect(streams.length).toBeGreaterThanOrEqual(1);
});

test("pages have readable addresses: the project and an open item by their keys, old links rewritten", async ({ page }) => {
  const { key } = await api<{ key: string }>("GET", `/projects/${projectId}`);
  const item = await api<{ key: string }>("GET", `/items/${ids.planned}`);
  // (beforeEach opened the board by the older form, with the project's id.)
  await expect(page).toHaveURL(`${base}/${key}/board`);
  await page.locator(`[data-card-id="${ids.planned}"]`).click();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${base}/${key}/board?item=${item.key}`);
  await expect(page.getByRole("complementary", { name: "Item" })).toContainText("Already planned");

  // Opened cold, in any case of the keys, each address is its page; the bar shows it in its one form.
  await page.goto(`${base}/${key.toLowerCase()}/roadmap?item=${item.key.toLowerCase()}`);
  const nav = page.locator(".st-project-sidebar");
  await expect(nav.getByRole("button", { name: "Roadmap", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("complementary", { name: "Item" })).toContainText("Already planned");
  await expect(page).toHaveURL(`${base}/${key}/roadmap?item=${item.key}`);
  await page.goto(`${base}/${key}`);
  await expect(nav.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goto(`${base}/settings`);
  await expect(nav.getByRole("button", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");

  // Back and Forward walk the pages.
  await page.goBack();
  await expect(page).toHaveURL(`${base}/${key}`);
  await page.goForward();
  await expect(page).toHaveURL(`${base}/settings`);

  // An item's link alone finds its project. A key that is no project's goes Home.
  await page.goto(`${base}/?item=${item.key}`);
  await expect(page).toHaveURL(`${base}/${key}?item=${item.key}`);
  await expect(page.getByRole("complementary", { name: "Item" })).toContainText("Already planned");
  await page.goto(`${base}/ZZZ/board`);
  await expect(page).toHaveURL(`${base}/`);
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();

  // A project's old key still opens it after the key changes.
  await api("PATCH", `/projects/${projectId}`, { key: "NEW" });
  await page.goto(`${base}/${key}/board`);
  await expect(page.locator("[data-card-id]").first()).toBeVisible();
  await expect(page).toHaveURL(`${base}/NEW/board`);
  await api("PATCH", `/projects/${projectId}`, { key });
});

test("settings are in sections; Help opens what agents can do, and ? the shortcuts", async ({ page }) => {
  const key = (await api<{ key: string }>("GET", `/projects/${projectId}`)).key;
  const section = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(`${base}/${key}/board`);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(`${base}/${key}/settings`);
  for (const name of ["Project", "Workspace", "Appearance", "Agents & MCP", "Shortcuts", "About"]) await expect(section(name)).toBeVisible();
  await expect(section("Project")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "app", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Milestones" })).toBeVisible();
  await section("About").click();
  await expect(page).toHaveURL(`${base}/${key}/settings/about`);
  await expect(page.getByRole("heading", { name: "Service" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Milestones" })).toHaveCount(0);
  // Which browser draws HTML frames: whichever this machine has, else what to do.
  const { browser } = (await (await fetch(`${base}/api/health`)).json()) as { browser: { name: string } | null };
  const service = page.getByRole("region", { name: "Service" });
  await expect(service.getByText("Draws HTML frames")).toContainText(browser?.name ?? "None found");
  await page.route("**/health", async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), browser: null, browserSetTo: null } }));
  await page.reload();
  await expect(service.getByText("Draws HTML frames")).toContainText("None found");
  await expect(service.getByText("Install Chrome")).toBeVisible();
  await page.unroute("**/health");
  await page.route("**/health", async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), browser: null, browserSetTo: "/opt/gone" } }));
  await page.reload();
  await expect(service.getByText("/opt/gone")).toBeVisible();
  await expect(service.getByText("Install Chrome")).toHaveCount(0);
  await page.unroute("**/health");

  // Appearance: light, dark or the device's, stored for this browser.
  await section("Appearance").click();
  await expect(page).toHaveURL(`${base}/${key}/settings/appearance`);
  const choices = page.getByRole("group", { name: "Appearance" });
  await choices.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-strata", "dark");
  await expect(choices.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  await choices.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-strata", "light");
  await choices.getByRole("button", { name: "System" }).click();
  await expect(choices.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");

  // Help (from the palette): how Claude Code reaches slate, the slash commands, and every MCP tool, from the server itself.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Help: connect an agent");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${base}/${key}/settings/agents`);
  await expect(page.getByRole("heading", { name: "Claude Code" })).toBeVisible();
  await page.getByRole("group", { name: "Connection method" }).getByRole("button", { name: "CLI" }).click();
  await expect(page.locator(".st-snippet")).toContainText("slate connect");
  const commands = page.getByRole("region", { name: "Slash commands" });
  await expect(commands).toContainText("/slate:work");
  await expect(commands).toContainText("plan_phase");
  const tools = page.getByRole("region", { name: "MCP tools" });
  await expect(tools).toContainText("get_board");
  await expect(tools.getByRole("heading", { name: "Artifacts" })).toBeVisible();
  await tools.getByRole("searchbox", { name: "Filter tools" }).fill("delete");
  await expect(tools.locator("summary").getByText("Destructive", { exact: true })).toHaveCount(4);
  await expect(tools).not.toContainText("get_board");
  await tools.getByRole("searchbox", { name: "Filter tools" }).fill("");
  await tools.getByRole("combobox", { name: "Tool access filter" }).selectOption("read");
  await expect(tools).toContainText("get_board");
  await expect(tools.locator("summary").getByText("Can write", { exact: true })).toHaveCount(0);

  // ? anywhere opens the shortcuts; the address keeps the section across a reload.
  await page.goto(`${base}/${key}/board`);
  await page.keyboard.press("?");
  await expect(page).toHaveURL(`${base}/${key}/settings/shortcuts`);
  await page.reload();
  await expect(section("Shortcuts")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Board" })).toContainText("Move the card to that column");
  await page.getByRole("searchbox", { name: "Find a shortcut" }).fill("undo");
  await expect(page.getByRole("region", { name: "Board" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Designs and pages" })).toContainText("Undo");
  await page.goto(`${base}/settings/agents`);
  await expect(section("Agents & MCP")).toHaveAttribute("aria-pressed", "true");
});

test("project settings save details, refuse a folder outside the workspace, and switch statuses", async ({ page }) => {
  const key = (await api<{ key: string }>("GET", `/projects/${projectId}`)).key;
  await page.goto(`${base}/${key}/settings`);
  const details = page.locator(".st-pref-group").filter({ has: page.getByRole("heading", { name: "Project details" }) });
  await details.getByRole("textbox", { name: "Description" }).fill("Settings e2e");
  await details.getByRole("button", { name: "Save project details" }).click();
  await expect.poll(async () => (await api<{ description: string | null }>("GET", `/projects/${projectId}`)).description).toBe("Settings e2e");
  await expect(details.getByRole("button", { name: "Save project details" })).toBeDisabled();

  // A folder outside the workspace is refused, and says why.
  await details.getByRole("textbox", { name: "Repository folder" }).fill("/");
  await details.getByRole("button", { name: "Save project details" }).click();
  await expect(details.getByRole("alert")).toBeVisible();
  await details.getByRole("button", { name: "Cancel" }).click();

  const project = await api<{ inheritsStatuses: boolean; statuses: { key: string; label: string }[] }>("GET", `/projects/${projectId}`);
  if (project.inheritsStatuses) await page.getByRole("button", { name: "Override for this project" }).click();
  await expect(page.getByRole("button", { name: "Save statuses" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Use the workspace statuses instead" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Kind" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Use the workspace statuses instead" }).click();
  await expect(page.getByRole("button", { name: "Override for this project" })).toBeVisible();
});

test("the drawer lists commits that mention an item and attaches one as a ref", async ({ page }) => {
  const repo = path.join(home, "ws", "gitapp");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q"], { cwd: repo, env: GIT_ENV });
  const gitProject = (await api<{ id: string }>("POST", "/projects", { name: "gitapp", path: repo })).id;
  const item = (await api<{ id: string }>("POST", "/items", { projectId: gitProject, title: "Show commits in the drawer", status: "in_motion" })).id;
  const subject = "feat(ui): lists discovered commits in the drawer with subject, sha, date";
  expect(subject).toHaveLength(72);
  const first = gitCommit(repo, `fix(core): resolve abbreviated shas\n\nslate: ${item}`);
  const second = gitCommit(repo, `${subject}\n\nslate: ${item}`);
  gitCommit(repo, "chore: unrelated");

  await page.goto(`${base}/?project=${gitProject}&item=${item}`);
  const drawer = page.locator("aside[aria-label=Item]");
  const commits = drawer.getByRole("region", { name: "Commits" });
  await expect(commits.locator("[data-commit]")).toHaveCount(2);
  await expect(commits.locator("[data-commit]").nth(0)).toContainText(second.slice(0, 7));
  await expect(commits.locator("[data-commit]").nth(0)).toContainText(subject);
  await expect(commits.locator("[data-commit]").nth(1)).toContainText("fix(core): resolve abbreviated shas");
  await expect(commits.locator("[data-commit]").nth(0)).toContainText("discovered");

  const body = drawer.locator(".st-item-scroll");
  const overflow = () => body.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);

  await commits.getByRole("button", { name: `Attach commit ${first.slice(0, 7)}` }).click();
  await expect(commits.locator("[data-commit]")).toHaveCount(1);
  const refRow = drawer.getByRole("region", { name: "References" }).getByRole("button", { name: /resolve abbreviated shas/ });
  await expect(refRow).toContainText(first.slice(0, 7));
  const refs = await api<{ refs: { type: string; target: string; commit: { subject: string } | null }[] }>("GET", `/items/${item}`);
  expect(refs.refs).toEqual([expect.objectContaining({ type: "commit", target: first, commit: expect.objectContaining({ subject: "fix(core): resolve abbreviated shas" }) })]);
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test("the drawer lists commits from sibling repositories with their project name", async ({ page }) => {
  const repo = path.join(home, "ws", "site");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-c", "init.defaultBranch=main", "init", "-q"], { cwd: repo, env: GIT_ENV });
  await api("POST", "/projects", { name: "site", path: repo });
  const item = (await api<{ id: string }>("POST", "/items", { projectId, title: "Planned here, shipped in site", status: "in_motion" })).id;
  const sha = gitCommit(repo, `feat(site): the landing page\n\nslate: ${item}`);

  await page.goto(`${base}/?project=${projectId}&item=${item}`);
  const drawer = page.locator("aside[aria-label=Item]");
  const row = drawer.getByRole("region", { name: "Commits" }).locator(`[data-commit="${sha}"]`);
  await expect(row).toContainText("feat(site): the landing page");
  await expect(row.locator("[data-commit-project]")).toHaveText("site");
  expect(await drawer.locator(".st-item-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

// Each next-step test gets a project of its own, so their moves never touch the shared seed or each other.
type StatusKind = "backlog" | "active" | "review" | "done";
let fresh = 0;
let freshWorkspace: string | undefined;
async function freshProject(statuses?: [key: string, kind: StatusKind][], milestones?: string[]): Promise<string> {
  const dir = path.join(home, "fresh", `p${++fresh}`);
  mkdirSync(dir, { recursive: true });
  freshWorkspace ??= (await api<{ id: string }>("POST", "/workspaces", { name: "fresh", rootPath: path.join(home, "fresh") })).id;
  const id = (await api<{ id: string }>("POST", "/projects", { workspaceId: freshWorkspace, name: `fresh-${fresh}`, path: dir })).id;
  if (statuses) {
    await api("PUT", `/projects/${id}/statuses`, {
      statuses: statuses.map(([key, kind], position) => ({ key, label: key[0]!.toUpperCase() + key.slice(1), kind, position, isDefault: position === 0 })),
    });
  }
  if (milestones) await api("PATCH", `/projects/${id}`, { milestones });
  return id;
}
const addItem = async (projectId: string, title: string, status: string, milestone?: string) =>
  (await api<{ id: string }>("POST", "/items", { projectId, title, status, ...(milestone ? { milestone } : {}) })).id;
const columnItems = async (projectId: string, key: string) =>
  (await api<{ columns: { key: string; items: { id: string }[] }[] }>("GET", `/projects/${projectId}/board?includeDone=true`)).columns.find((c) => c.key === key)!.items.map((i) => i.id);
// Two columns of every kind, so "the first column of a kind" is not the only one.
const TWO_OF_EACH: [string, StatusKind][] = [
  ["inbox", "backlog"],
  ["someday", "backlog"],
  ["doing", "active"],
  ["polishing", "active"],
  ["check", "review"],
  ["qa", "review"],
  ["shipped", "done"],
  ["archived", "done"],
];
const NO_ACTIVE: [string, StatusKind][] = [
  ["inbox", "backlog"],
  ["someday", "backlog"],
  ["check", "review"],
  ["shipped", "done"],
];

test.describe("Overview: Ready for you to check", () => {
  const checkRow = (page: Page, title: string) => page.getByRole("region", { name: /^Ready to check/ }).getByRole("listitem").filter({ hasText: title });

  test("Mark done moves the item to the top of the first done column", async ({ page }) => {
    const p = await freshProject(TWO_OF_EACH);
    await addItem(p, "Already shipped", "shipped");
    const item = await addItem(p, "Try the export", "qa");
    await page.goto(`${base}/?project=${p}`);
    await checkRow(page, "Try the export").getByRole("button", { name: "Mark done" }).click();
    await expect.poll(() => statusOf(item)).toBe("shipped");
    expect((await columnItems(p, "shipped"))[0]).toBe(item);
    await expect(checkRow(page, "Try the export")).toHaveCount(0);
  });

  test("Send back moves the item to the first active column", async ({ page }) => {
    const p = await freshProject(TWO_OF_EACH);
    await addItem(p, "Already doing", "doing");
    const item = await addItem(p, "Fix the import", "check");
    await page.goto(`${base}/?project=${p}`);
    await checkRow(page, "Fix the import").getByRole("button", { name: /Send back/ }).click();
    await expect.poll(() => statusOf(item)).toBe("doing");
    expect((await columnItems(p, "doing"))[0]).toBe(item);
    await expect(checkRow(page, "Fix the import")).toHaveCount(0);
  });

  test("Send back moves the item to the first backlog column when there is no active one", async ({ page }) => {
    const p = await freshProject(NO_ACTIVE);
    const item = await addItem(p, "Rework the copy", "check");
    await page.goto(`${base}/?project=${p}`);
    await checkRow(page, "Rework the copy").getByRole("button", { name: /Send back/ }).click();
    await expect.poll(() => statusOf(item)).toBe("inbox");
    await expect(checkRow(page, "Rework the copy")).toHaveCount(0);
  });
});

test("Up next lists the current milestone's not-started items, then the next milestone's", async ({ page }) => {
  const p = await freshProject(undefined, ["M1", "M2"]);
  const open = [await addItem(p, "M1 backlog", "backlog", "M1"), await addItem(p, "M1 planned", "planned", "M1")];
  const moving = [await addItem(p, "M1 doing", "in_motion", "M1"), await addItem(p, "M1 checking", "to_test", "M1")];
  await addItem(p, "M1 finished", "done", "M1");
  await addItem(p, "M2 backlog", "backlog", "M2");
  await addItem(p, "Loose backlog", "backlog");
  await page.goto(`${base}/?project=${p}`);
  const next = page.getByRole("region", { name: /^Up next/ });
  await expect(next.getByRole("heading")).toHaveText(/^Up next in M1\s*2$/);
  await expect(next.getByRole("listitem")).toHaveText([/M1 backlog\s*Backlog$/, /M1 planned\s*Planned$/]);
  // Finishing M1 makes M2 current, live.
  for (const id of [...open, ...moving]) await api("POST", `/items/${id}/move`, { status: "done" });
  await expect(next.getByRole("heading")).toHaveText(/^Up next in M2\s*1$/);
  await expect(next.getByRole("listitem")).toHaveText([/M2 backlog\s*Backlog$/]);
});

test("Up next lists items without a milestone when the project has none", async ({ page }) => {
  const p = await freshProject();
  await addItem(p, "Not started", "backlog");
  await addItem(p, "Under way", "in_motion");
  await addItem(p, "Shipped", "done");
  await page.goto(`${base}/?project=${p}`);
  const next = page.getByRole("region", { name: /^Up next/ });
  await expect(next.getByRole("heading")).toHaveText(/^Up next\s*1$/);
  await expect(next.getByRole("listitem")).toHaveText([/Not started\s*Backlog$/]);
});

test("In motion's next action moves the item to the first review column", async ({ page }) => {
  const p = await freshProject(TWO_OF_EACH);
  const item = await addItem(p, "Wire the export", "polishing");
  await page.goto(`${base}/?project=${p}`);
  await page.getByRole("region", { name: /^In motion/ }).getByRole("listitem").filter({ hasText: "Wire the export" }).getByRole("button", { name: "Ready to check" }).click();
  await expect.poll(() => statusOf(item)).toBe("check");
  await expect(page.getByRole("region", { name: /^Ready to check/ }).getByRole("listitem")).toHaveText([/Wire the export/]);
});

test("the roadmap lists milestones in the project's order, the first unfinished one current, and folds each", async ({ page }) => {
  const p = await freshProject(undefined, ["Alpha", "Beta", "Gamma"]);
  await addItem(p, "Alpha shipped", "done", "Alpha");
  await addItem(p, "Beta first", "backlog", "Beta");
  await addItem(p, "Gamma first", "backlog", "Gamma");
  await addItem(p, "Loose end", "backlog");
  await page.goto(`${base}/?project=${p}&view=roadmap`);
  const work = page.locator(".st-planning-work");
  const toggles = work.getByRole("button", { expanded: true, name: /^(Alpha|Beta|Gamma|No milestone)/ });
  await expect(toggles).toHaveText([/^Alpha/, /^Beta\s*Current/, /^Gamma/, /^No milestone/]);
  // A finished milestone's items fold away until asked for.
  await expect(work.getByRole("button", { name: "Alpha shipped" })).toHaveCount(0);
  await work.getByRole("button", { name: "Show 1 completed" }).click();
  await expect(work.getByRole("button", { name: "Alpha shipped" })).toBeVisible();
  // A milestone's own toggle hides its items.
  await work.getByRole("button", { name: /^Beta/, expanded: true }).click();
  await expect(work.getByRole("button", { name: "Beta first" })).toHaveCount(0);
  await expect(work.getByRole("button", { name: "Gamma first" })).toBeVisible();
  // The overview's milestone list opens the roadmap at that milestone.
  await page.goto(`${base}/?project=${p}`);
  await page.locator(".st-plan-links").getByRole("button", { name: /^Gamma/ }).click();
  await expect(page).toHaveURL(/\/roadmap$/);
  await expect(page.locator(".st-planning-work").getByRole("button", { name: /^Gamma/, expanded: true })).toBeInViewport();
});

test.describe("Item panel next steps", () => {
  const open = async (page: Page, projectId: string, item: string) => {
    await page.goto(`${base}/?project=${projectId}&view=board&item=${item}`);
    const drawer = page.locator("aside[aria-label=Item]");
    await expect(drawer).toBeVisible();
    return (name: string) => drawer.getByRole("button", { name, exact: true });
  };

  test("Start, Ready to check, Mark done and Reopen walk an item through the first column of each kind", async ({ page }) => {
    const p = await freshProject(TWO_OF_EACH);
    const item = await addItem(p, "Walk the workflow", "someday");
    const button = await open(page, p, item);
    await expect(button("Mark done")).toHaveCount(0);
    await button("Start").click();
    await expect.poll(() => statusOf(item)).toBe("doing");
    await expect(button("Start")).toHaveCount(0);
    await button("Ready to check").click();
    await expect.poll(() => statusOf(item)).toBe("check");
    await button("Mark done").click();
    await expect.poll(() => statusOf(item)).toBe("shipped");
    await button("Reopen").click();
    await expect.poll(() => statusOf(item)).toBe("doing");
  });

  test("Mark done from an active column and Send back from review", async ({ page }) => {
    const p = await freshProject(TWO_OF_EACH);
    const active = await addItem(p, "Small fix", "polishing");
    let button = await open(page, p, active);
    await button("Mark done").click();
    await expect.poll(() => statusOf(active)).toBe("shipped");
    const review = await addItem(p, "Needs another pass", "qa");
    button = await open(page, p, review);
    await button("Send back").click();
    await expect.poll(() => statusOf(review)).toBe("doing");
    await expect(button("Ready to check")).toBeVisible();
  });

  test("with no active column, Send back and Reopen go to the first backlog column", async ({ page }) => {
    const p = await freshProject(NO_ACTIVE);
    const review = await addItem(p, "Back to the inbox", "check");
    let button = await open(page, p, review);
    await expect(button("Start")).toHaveCount(0);
    await button("Send back").click();
    await expect.poll(() => statusOf(review)).toBe("inbox");
    // With no active column there is no Start either.
    await expect(button("Start")).toHaveCount(0);
    const done = await addItem(p, "Shipped too soon", "shipped");
    button = await open(page, p, done);
    await button("Reopen").click();
    await expect.poll(() => statusOf(done)).toBe("inbox");
  });
});

test("the project switcher counts open items, with the ones in motion first", async ({ page }) => {
  const root = path.join(home, "side");
  mkdirSync(path.join(root, "quiet"), { recursive: true });
  mkdirSync(path.join(root, "busy"), { recursive: true });
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "side", rootPath: root });
  const quiet = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "quiet", path: path.join(root, "quiet") })).id;
  await api("POST", "/projects", { workspaceId: ws.id, name: "busy", path: path.join(root, "busy") });
  const first = (await api<{ id: string }>("POST", "/items", { projectId: quiet, title: "One", status: "backlog" })).id;
  await api("POST", "/items", { projectId: quiet, title: "Two", status: "planned" });
  await api("POST", "/items", { projectId: quiet, title: "Finished", status: "done" });
  await page.goto(`${base}/?project=${quiet}&view=board`);
  const choices = page.getByRole("group", { name: "project choices" });
  const open = async () => {
    if (!(await choices.isVisible())) await page.getByTitle("Switch project").click();
  };
  await open();
  await expect(choices.getByRole("button", { name: /^quiet/ }).locator("code")).toHaveText("2");
  await expect(choices.getByRole("button", { name: /^busy/ }).locator("code")).toHaveText("0");
  await api("POST", `/items/${first}/move`, { status: "in_motion" });
  await expect(choices.getByRole("button", { name: /^quiet/ }).locator("code")).toHaveText("1·2");
});

test("at phone width no view scrolls the page sideways or clips the view tabs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const views: [string, string][] = [
    ["home", "/"],
    ["overview", `/?project=${projectId}`],
    ["board", `/?project=${projectId}&view=board`],
    ["roadmap", `/?project=${projectId}&view=roadmap`],
    ["item panel", `/?project=${projectId}&view=board&item=${ids.wide}`],
  ];
  for (const [name, url] of views) {
    await page.goto(base + url);
    await expect(page.locator("main")).not.toBeEmpty();
    await page.waitForLoadState("networkidle");
    const width = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
    expect(width.doc, `${name}: page is ${width.doc}px wide`).toBeLessThanOrEqual(390);
    expect(width.body, `${name}: body is ${width.body}px wide`).toBeLessThanOrEqual(390);
    // The board scrolls sideways by design; every other container in the view must fit.
    for (const el of await page.locator("main > div:not(:has([data-column]))").all()) {
      const { cls, sw, cw } = await el.evaluate((e) => ({ cls: e.className, sw: e.scrollWidth, cw: e.clientWidth }));
      expect(sw, `${name}: ${cls} overflows by ${sw - cw}px`).toBeLessThanOrEqual(cw);
    }
    // Nothing sticks out past the right edge, except inside what scrolls sideways or ends in an ellipsis on purpose.
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("header *, main *")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.right <= innerWidth + 1) return false;
          for (let a = el.parentElement; a; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.textOverflow === "ellipsis") return false;
          }
          return true;
        })
        .map((el) => `${el.tagName.toLowerCase()}.${el.className} "${el.textContent?.slice(0, 30)}"`),
    );
    expect(clipped, `${name}: cut off at the right edge`).toEqual([]);
    // Every view tab shows whole, not scrolled out of its strip.
    const tabs = await page.getByRole("tab").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const list = el.closest("[role=tablist]")!.getBoundingClientRect();
        return { text: el.textContent, inside: r.left >= list.left - 1 && r.right <= Math.min(list.right, innerWidth) + 1 };
      }),
    );
    for (const tab of tabs) expect(tab.inside, `${name}: the ${tab.text} tab is cut off`).toBe(true);
    if (name === "item panel") {
      const drawer = page.locator("aside[aria-label=Item]");
      const box = (await drawer.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(await drawer.locator(".st-item-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
  }
});

test("a file ref with a line range shows the range and opens the file scrolled to it, highlighted", async ({ page }) => {
  const repo = path.join(home, "ws", "viewer");
  mkdirSync(path.join(repo, "src"), { recursive: true });
  writeFileSync(path.join(repo, "src", "long.ts"), Array.from({ length: 200 }, (_, i) => `const line${i + 1} = ${i + 1};\n`).join(""));
  const viewer = (await api<{ id: string }>("POST", "/projects", { name: "viewer", path: repo })).id;
  const item = (await api<{ id: string }>("POST", "/items", { projectId: viewer, title: "Look at the loop", refs: [{ type: "file", target: "src/long.ts#L120-122" }] })).id;

  await page.goto(`${base}/?project=${viewer}&item=${item}`);
  const drawer = page.locator("aside[aria-label=Item]");
  const ref = drawer.getByRole("button", { name: /^src\/long\.ts/ });
  await expect(ref).toContainText("L120–122");
  await ref.click();
  const dialog = page.getByRole("dialog", { name: "src/long.ts#L120-122" });
  await expect(dialog.locator("header")).toContainText("L120–122");
  await expect(dialog.locator("[data-highlighted]")).toHaveText(["const line120 = 120;", "const line121 = 121;", "const line122 = 122;"]);
  await expect(dialog.locator('[data-line="1"]')).toHaveCount(1);
  await expect(dialog.locator('[data-line="120"]')).toBeInViewport();
  await expect(dialog.locator('[data-line="1"]')).not.toBeInViewport();
});
