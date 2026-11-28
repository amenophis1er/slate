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

test("Home shows what needs you, a card per project, and a card opens its overview", async ({ page }) => {
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page).toHaveURL(`${base}/`);
  await expect(page.locator(`[data-needs-project="${projectId}"]`)).toContainText("1 to check");
  await expect(page.locator(`[data-needs-project="${ids.lib}"]`)).toHaveCount(0);
  const card = page.locator(`[data-project-id="${ids.lib}"]`);
  await expect(card).toContainText("lib");
  await expect(card).toContainText("work");
  await expect(card).toContainText("Ship the lib");
  await expect(card.getByText(/^\d+ doing now$/)).toHaveText("1 doing now");
  await api("POST", "/items", { projectId: ids.lib, title: "Arrives live", status: "in_motion" });
  await expect(card.getByText(/^\d+ doing now$/)).toHaveText("2 doing now");
  await card.click();
  await expect(page).toHaveURL(new RegExp(`project=${ids.lib}$`));
  await expect(page.locator('section[aria-labelledby="doing-h"] li [class*=itemTitle]')).toHaveText(["Ship the lib", "Arrives live"]);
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

  const body = drawer.locator("[class*=body]");
  const overflow = () => body.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);

  await commits.getByRole("button", { name: `Attach commit ${first.slice(0, 7)}` }).click();
  await expect(commits.locator("[data-commit]")).toHaveCount(1);
  const refRow = drawer.locator("section", { has: page.locator(".label", { hasText: /^Refs$/ }) }).getByRole("button", { name: /resolve abbreviated shas/ });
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
  expect(await drawer.locator("[class*=body]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
