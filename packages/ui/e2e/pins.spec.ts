/**
 * Pinned projects against the built server (`pnpm -r build` first): one list in the sidebar of every page and tab.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";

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

interface Made {
  id: string;
  key: string;
}

const ids: Record<string, Made> = {};
let port: number;

async function serve() {
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), SLATE_NO_UPDATE_CHECK: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then(async (r) => ((await r.json()) as { pid: number }).pid === server.pid, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-pins-")));
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  await serve();
  for (const [workspace, names] of [["studio", ["storefront", "till", "ledger"]], ["clients", ["harbour", "orchard"]]] as const) {
    mkdirSync(path.join(home, workspace));
    const { id } = await api<Made>("POST", "/workspaces", { name: workspace, rootPath: path.join(home, workspace) });
    for (const name of names) {
      mkdirSync(path.join(home, workspace, name));
      ids[name] = await api<Made>("POST", "/projects", { workspaceId: id, name, path: path.join(home, workspace, name) });
    }
  }
});

test.beforeEach(async () => {
  for (const { id } of Object.values(ids)) await api("PATCH", `/projects/${id}`, { pinned: false, archived: false });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

const pin = async (...names: string[]) => {
  for (const name of names) await api("PATCH", `/projects/${ids[name]!.id}`, { pinned: true });
};
const list = (page: Page) => page.getByRole("navigation", { name: "Pinned projects" });
const pins = (page: Page) => list(page).locator("[data-pin]");
const order = (page: Page) => pins(page).evaluateAll((rows) => rows.map((r) => r.firstElementChild!.textContent));
const at = (name: string, view: string) => `${base}/${ids[name]!.key}${view ? `/${view}` : ""}`;

test("pinned beside the name, in the menu and on Home; every tab has them at once, and they outlive the server", async ({ page, context }) => {
  await page.goto(at("storefront", "board"));
  const other = await context.newPage();
  await other.goto(base);
  await expect(other.getByRole("button", { name: "Open storefront board" })).toBeVisible();
  await expect(list(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Pin storefront" }).click();
  await expect(pins(page)).toHaveCount(1);
  await expect(pins(other)).toHaveText("storefront");
  await page.getByTitle("Switch project").click();
  await page.getByLabel("project choices").getByRole("button", { name: "Pin till" }).click();
  await expect(page.getByLabel("project choices")).toBeVisible();
  await expect(pins(other)).toHaveCount(2);
  // Home has every workspace's.
  await other.getByRole("button", { name: "Pin harbour" }).click();
  await expect.poll(() => order(page)).toEqual(["storefront", "till", "harbour"]);

  server.kill();
  await once(server, "exit");
  await serve();
  await other.reload();
  await expect.poll(() => order(other)).toEqual(["storefront", "till", "harbour"]);

  await pins(other).nth(1).hover();
  await other.getByRole("button", { name: "Unpin till" }).click();
  await expect.poll(() => order(page)).toEqual(["storefront", "harbour"]);
  // By keyboard the focus goes to the pin that is left.
  await other.getByRole("button", { name: "Unpin harbour" }).press("Enter");
  await expect(pins(other)).toHaveCount(1);
  await expect(pins(other)).toHaveText("storefront");
  await expect(pins(other)).toBeFocused();
  await api("PATCH", `/projects/${ids.till!.id}`, { pinned: true });
  await api("PATCH", `/projects/${ids.storefront!.id}`, { archived: true });
  await expect.poll(() => order(page)).toEqual(["till"]);
  // Archived, it has no pin to press, in the menu (still open from above) or beside its name.
  await expect(page.getByLabel("project choices").getByRole("button", { name: "Pin till" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pin storefront" })).toHaveCount(0);
});

test("a click or g and the place opens the project on the same page, else its board", async ({ page }) => {
  await pin("storefront", "harbour");
  const card = await api<Made>("POST", "/items", { projectId: ids.storefront!.id, title: "Rework the checkout" });
  await page.goto(at("storefront", "roadmap"));
  await pins(page).nth(1).click();
  await expect(page).toHaveURL(at("harbour", "roadmap"));
  await expect(pins(page).nth(1)).toHaveAttribute("aria-current", "true");
  await page.goto(at("harbour", "issues"));
  await expect(page.getByText("Nothing reported yet.")).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("1");
  await expect(page).toHaveURL(at("storefront", "issues"));

  // On the board a digit moves the selected card: not after a g, not even one that names no pin.
  await page.goto(at("storefront", "board"));
  await page.getByText("Rework the checkout").click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("4");
  await page.keyboard.press("g");
  await page.keyboard.press("2");
  await expect(page).toHaveURL(at("harbour", "board"));
  expect((await api<{ status: string }>("GET", `/items/${card.id}`)).status).toBe("backlog");

  // An open artifact stays behind, and a project with none opens on its board. So does one from Home.
  const doc = await api<Made>("POST", `/projects/${ids.storefront!.id}/artifacts`, { kind: "markdown", title: "Notes", content: "# Notes" });
  await page.goto(at("storefront", `artifacts/${doc.key}`));
  await expect(page.getByText("Notes").first()).toBeVisible();
  await page.locator("body").press("g");
  await page.locator("body").press("2");
  await expect(page).toHaveURL(at("harbour", "board"));
  // From the project menu, the same page missing leads to the overview, also after a pin led to the board.
  await page.goto(at("storefront", "artifacts"));
  await pins(page).nth(1).click();
  await expect(page).toHaveURL(at("harbour", "board"));
  await page.evaluate((p) => (history.pushState(null, "", p), window.dispatchEvent(new PopStateEvent("popstate"))), `/${ids.harbour!.key}/artifacts`);
  await expect(page).toHaveURL(at("harbour", ""));
  await page.goto(base);
  await pins(page).first().click();
  await expect(page).toHaveURL(at("storefront", "board"));
});

test("several changes at once on a slow connection stay as made, and one that is refused goes", async ({ page }) => {
  await page.goto(base);
  const button = (name: string) => page.getByRole("button", { name: `Pin ${name}`, exact: true });
  await expect(button("till")).toBeAttached();
  let refuse = "";
  await page.route("**/api/projects/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await new Promise((r) => setTimeout(r, 300));
    if (refuse && route.request().url().endsWith(refuse)) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "no" } }) });
    return route.continue();
  });
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { seen: number[] }).seen = []);
    new MutationObserver(() => seen.push(document.querySelectorAll("[data-pin]").length)).observe(document.body, { childList: true, subtree: true });
  });
  for (const name of ["storefront", "till", "ledger", "harbour"]) await button(name).click();
  const saved = async () => (await api<{ name: string }[]>("GET", "/projects?pinned=true")).map((p) => p.name);
  await expect.poll(saved).toEqual(["storefront", "till", "ledger", "harbour"]);
  await page.waitForTimeout(400);
  // No answer to an earlier one took a later one away for a moment.
  const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen.at(-1)).toBe(4);

  refuse = ids.till!.id;
  await button("till").click();
  await expect(pins(page)).toHaveCount(3);
  await expect.poll(() => order(page)).toEqual(["storefront", "till", "ledger", "harbour"]);
});

test("the counts follow the work", async ({ page }) => {
  await pin("ledger");
  await page.goto(at("storefront", "board"));
  await expect(pins(page)).toHaveAccessibleName("ledger");
  // One at a time: an item's event would bring the issues' count with it.
  const issue = await api<Made>("POST", `/projects/${ids.ledger!.id}/issues`, { title: "Totals differ", reporter: "check" });
  await expect(pins(page)).toHaveAccessibleName("ledger, 1 open issue");
  const item = await api<Made>("POST", "/items", { projectId: ids.ledger!.id, title: "Close the month", status: "in_motion" });
  await expect(pins(page)).toHaveAccessibleName("ledger, 1 in motion, 1 open issue");
  await api("POST", `/items/${item.id}/move`, { status: "done" });
  await expect(pins(page)).toHaveAccessibleName("ledger, 1 open issue");
  await api("POST", `/issues/${issue.id}/triage`, { action: "dismiss" });
  await expect(pins(page)).toHaveAccessibleName("ledger");
});

test("moved with the mouse and with the keyboard", async ({ page }) => {
  await pin("storefront", "till", "harbour");
  await page.goto(at("storefront", "board"));
  await expect(pins(page)).toHaveCount(3);
  const from = (await pins(page).nth(2).boundingBox())!;
  const to = (await pins(page).nth(0).boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y - 10, { steps: 4 });
  await page.mouse.move(to.x + 20, to.y + 8, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual(["harbour", "storefront", "till"]);
  // It was dragged, not clicked.
  await expect(page).toHaveURL(at("storefront", "board"));

  await page.getByRole("button", { name: "Move harbour" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Picked up harbour, place 1 of 3.")).toBeAttached();
  // The rows are measured once one is picked up; an arrow in the same instant would find nowhere to go.
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowDown");
  await expect(page.getByText("harbour is at place 2 of 3.")).toBeAttached();
  await page.keyboard.press("Space");
  await expect.poll(() => order(page)).toEqual(["storefront", "harbour", "till"]);
  const saved = async () => (await api<{ name: string }[]>("GET", "/projects?pinned=true")).map((p) => p.name);
  await expect.poll(saved).toEqual(["storefront", "harbour", "till"]);
});

test("at hand with the sidebar folded and on a phone", async ({ page }) => {
  await pin("storefront", "harbour");
  await page.goto(at("storefront", "board"));
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await list(page).getByRole("button", { name: "harbour" }).click();
  await expect(page).toHaveURL(at("harbour", "board"));
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(list(page)).toBeHidden();
  await page.getByTitle("Open navigation").click();
  await pins(page).locator("visible=true").first().click();
  await expect(page).toHaveURL(at("storefront", "board"));
  await expect(page.locator(".st-mobile-cover")).toHaveCount(0);
});
