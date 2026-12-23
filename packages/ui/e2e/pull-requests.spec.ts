/**
 * Pull request status on cards and in the drawer, against the built server (`pnpm -r build` first) with a fake `gh`
 * alone on its PATH. SLATE_E2E_SHOTS=<dir> also saves light, dark, narrow and wide screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { type FakeGhState, fakeGh, withRemotes } from "../../core/test/fake-gh.js";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
const STATE: FakeGhState = {
  hosts: ["github.com"],
  delay: 400,
  prs: {
    "github.com/ada/app#101": ["OPEN", false, "SUCCESS"],
    "github.com/ada/app#102": ["OPEN", false, "FAILURE"],
    "github.com/ada/app#103": ["OPEN", false, "PENDING"],
    "github.com/ada/app#104": ["OPEN", true],
    "github.com/ada/app#105": ["MERGED", false, "SUCCESS"],
    "github.com/ada/app#106": ["CLOSED", false, "FAILURE"],
  },
};
// Sharp enough to judge a 14px glyph by.
test.use({ deviceScaleFactor: 2 });

let server: ChildProcess;
let gh: ReturnType<typeof fakeGh>;
let home: string;
let base: string;
let project: { id: string; key: string };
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

async function item(title: string, status: string, refs: { type: string; target: string; label?: string }[], extra = {}): Promise<void> {
  ids[title] = (await api<{ id: string }>("POST", "/items", { projectId: project.id, title, status, refs, ...extra })).id;
}
const pr = (target: string, label?: string) => ({ type: "pr", target, ...(label ? { label } : {}) });

test.beforeAll(async () => {
  const before = process.env.PATH;
  gh = fakeGh(STATE);
  const only = process.env.PATH!;
  // For the server alone: the browser is started from this process.
  process.env.PATH = before;
  home = mkdtempSync(path.join(tmpdir(), "slate-e2e-prs-"));
  const repo = path.join(home, "ws", "app");
  mkdirSync(repo, { recursive: true });
  withRemotes(repo, { origin: "git@github.com:ada/app.git" });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], {
    env: { ...process.env, PATH: only, SLATE_HOME: path.join(home, "slate"), SLATE_NO_UPDATE_CHECK: "1" },
    stdio: "ignore",
  });
  await expect.poll(() => fetch(`${base}/health`).then((r) => r.ok, () => false), { timeout: 15_000 }).toBe(true);
  await api("POST", "/workspaces", { name: "ws", rootPath: path.join(home, "ws") });
  project = await api("POST", "/projects", { name: "app", path: repo });
  await item("Checks pass", "in_motion", [pr("101")], { milestone: "v1", tags: ["ui"] });
  await item("Checks fail", "in_motion", [pr("102")], { priority: 3 });
  await item("Checks run", "in_motion", [pr("https://github.com/ada/app/pull/103")]);
  await item("A draft", "planned", [pr("104")]);
  await item("Merged", "to_test", [pr("105")]);
  await item("Closed", "to_test", [pr("106")]);
  await item("Several", "planned", [pr("101", "server"), pr("102", "ui"), pr("https://github.com/ada/app/pull/103"), pr("104"), pr("105"), pr("106"), { type: "url", target: "https://example.com/plan" }]);
  await item("Not visible", "backlog", [pr("404")]);
  await item("Shipped", "done", [pr("105")]);
});

test.afterAll(() => {
  server?.kill();
  gh?.restore();
  if (home) rmSync(home, { recursive: true, force: true });
});

const card = (page: Page, title: string) => page.locator(`[data-card-id="${ids[title]}"]`);
const mark = (page: Page, title: string) => card(page, title).locator("[data-pr-state]");

async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("a card shows its pull request's state and checks, once they are read", async ({ page }) => {
  await page.goto(`${base}/${project.key}/board`);
  // The cards are there before GitHub has answered.
  await expect(card(page, "Checks pass")).toBeVisible();
  await expect(page.getByRole("img", { name: "Pull request #101 open, checks passing", exact: true })).toBeVisible();
  await expect(mark(page, "Checks fail")).toHaveAccessibleName("Pull request #102 open, checks failing");
  await expect(mark(page, "Checks run")).toHaveAccessibleName("Pull request #103 open, checks running");
  await expect(mark(page, "A draft")).toHaveAccessibleName("Pull request #104 draft");
  await expect(mark(page, "Merged")).toHaveAccessibleName("Pull request #105 merged, checks passing");
  await expect(mark(page, "Closed")).toHaveAccessibleName("Pull request #106 closed, checks failing");
  // Of several, the one to look at.
  await expect(mark(page, "Several")).toHaveAttribute("data-pr-checks", "failing");
  await expect(mark(page, "Several")).toHaveText("+5");
  await expect(mark(page, "Not visible")).toHaveCount(0);
  await expect(mark(page, "Shipped")).toHaveCount(0);
  await shots(page, "board-kanban-wide");
  if (SHOTS) for (const title of ["Checks pass", "Checks fail", "Checks run", "A draft", "Merged", "Closed", "Several"]) await card(page, title).screenshot({ path: path.join(SHOTS, `card-${title.toLowerCase().replaceAll(" ", "-")}.png`) });
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(mark(page, "Checks fail")).toBeVisible();
  await shots(page, "board-list-wide");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(mark(page, "Checks fail")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shots(page, "board-list-narrow");
  await page.getByRole("button", { name: "Kanban", exact: true }).click();
  await shots(page, "board-kanban-narrow");
});

test("the drawer says it in words beside the ref", async ({ page }) => {
  await page.goto(`${base}/${project.key}/board?item=${ids.Several}`);
  const refs = page.getByRole("region", { name: "References" });
  const line = (target: string) => refs.getByRole("button", { name: new RegExp(`^${target}`) });
  await expect(line("101")).toHaveAccessibleName("101 server Open Checks passing");
  await expect(line("102")).toHaveAccessibleName("102 ui Open Checks failing");
  await expect(line("https://github.com/ada/app/pull/103")).toHaveAccessibleName(/Open Checks running$/);
  await expect(line("104")).toHaveAccessibleName("104 Draft");
  await expect(line("105")).toHaveAccessibleName("105 Merged Checks passing");
  await expect(line("106")).toHaveAccessibleName("106 Closed Checks failing");
  await expect(refs.locator("[data-pr-state]")).toHaveCount(6);
  await shots(page, "drawer-wide");
  if (SHOTS) await refs.screenshot({ path: path.join(SHOTS, "drawer-references.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await refs.scrollIntoViewIfNeeded();
  expect(await refs.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await shots(page, "drawer-narrow");
});

test("a ref whose pull request is not visible is as it was", async ({ page }) => {
  await page.goto(`${base}/${project.key}/board?item=${ids["Not visible"]}`);
  const refs = page.getByRole("region", { name: "References" });
  await expect.poll(async () => (await api<{ pending: boolean }>("GET", `/items/${ids["Not visible"]}/prs`)).pending).toBe(false);
  await expect(refs.getByRole("button", { name: "404", exact: true })).toBeVisible();
  await expect(refs.locator("[data-pr-state]")).toHaveCount(0);
  await expect(refs.getByRole("alert")).toHaveCount(0);
  await shots(page, "drawer-not-visible");
});
