/** Checklists in an item's details, against the built server (`pnpm -r build` first): ticked on its page, by the user and an agent at once. */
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

interface Made {
  id: string;
  key: string;
}

/** A project of its own for each test and a way to add to it. */
async function project(name: string) {
  mkdirSync(path.join(home, "ws", name), { recursive: true });
  const made = await api<Made>("POST", "/projects", { workspaceId, name, path: path.join(home, "ws", name) });
  const add = (title: string, more: Record<string, unknown> = {}) => api<Made>("POST", "/items", { projectId: made.id, title, ...more });
  return { ...made, add };
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-checklist-")));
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

const detailsOf = async (id: string) => (await api<{ details: string }>("GET", `/items/${id}`)).details;

test("a point is ticked on the item's page, in the text as it is by then", async ({ page }) => {
  const shop = await project("storefront");
  const item = await shop.add("Rework the checkout", { details: "Do it.\n\n- [ ] Tests pass\n- [ ] Docs say so\n- [ ] Shown to the shop" });
  await page.goto(`${base}/${shop.key}/board?item=${item.key}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  const box = (name: string) => sheet.getByRole("listitem").filter({ hasText: name }).getByRole("checkbox");
  await box("Tests pass").click();
  // It ticks; the text is not opened for editing.
  await expect(box("Tests pass")).toBeChecked();
  await expect.poll(() => detailsOf(item.id)).toBe("Do it.\n\n- [x] Tests pass\n- [ ] Docs say so\n- [ ] Shown to the shop");
  await expect(sheet.getByRole("textbox", { name: "Details" })).toHaveCount(0);

  // Slow answers: several at once show at once, stay, and are all saved, with what an agent wrote meanwhile.
  let hold = true;
  await page.route(`**/api/items/${item.id}`, async (route) => {
    if (route.request().method() === "PATCH") while (hold) await new Promise((r) => setTimeout(r, 50));
    await route.continue();
  });
  await box("Docs say so").click();
  await box("Tests pass").click();
  await api("PATCH", `/items/${item.id}`, { details: "Done by the agent.\n\n- [ ] Before all\n- [x] Tests pass\n- [ ] Docs say so\n- [ ] Shown to the shop" });
  await expect(sheet.getByText("Done by the agent.")).toBeVisible();
  await expect(box("Docs say so")).toBeChecked();
  await expect(box("Tests pass")).not.toBeChecked();
  hold = false;
  await expect.poll(() => detailsOf(item.id)).toBe("Done by the agent.\n\n- [ ] Before all\n- [ ] Tests pass\n- [x] Docs say so\n- [ ] Shown to the shop");
  await expect(box("Docs say so")).toBeChecked();

  // One that is gone by the time it is saved is refused, and says so.
  hold = true;
  await box("Before all").click();
  await api("PATCH", `/items/${item.id}`, { details: "- [ ] Another" });
  hold = false;
  await expect(sheet.getByRole("alert")).toContainText("“Before all” is not in it");
  expect(await detailsOf(item.id)).toBe("- [ ] Another");
  await expect(box("Another")).not.toBeChecked();
});

test("a point an agent ticks while the user writes is kept, and so is what the user wrote", async ({ page }) => {
  const till = await project("till");
  const item = await till.add("Rounding", { details: "- [ ] Tests pass\n- [ ] Docs say so" });
  await page.goto(`${base}/${till.key}/board?item=${item.key}`);
  const sheet = page.getByRole("complementary", { name: "Item" });
  await sheet.getByRole("button", { name: "Write" }).click();
  const text = sheet.getByRole("textbox", { name: "Details" });
  await text.fill("- [ ] Tests pass\n- [ ] Docs say so\n- [ ] Till shows it");
  await api("POST", `/items/${item.id}/checklist`, { text: "Tests pass" });
  await page.waitForTimeout(200);
  await text.blur();
  await expect.poll(() => detailsOf(item.id)).toBe("- [x] Tests pass\n- [ ] Docs say so\n- [ ] Till shows it");
  await expect(sheet.getByRole("alert")).toHaveCount(0);

  // Ticked and unticked again while the save is retried: the last of them counts.
  let saves = 0;
  await page.route(`**/api/items/${item.id}`, async (route) => {
    if (route.request().method() === "PATCH" && saves++ < 2) await api("POST", `/items/${item.id}/checklist`, { text: "Docs say so", done: saves === 1 });
    await route.continue();
  });
  await text.fill("Mine.\n\n- [ ] Docs say so");
  await text.blur();
  await expect.poll(() => detailsOf(item.id)).toBe("Mine.\n\n- [ ] Docs say so");
  expect(saves).toBe(3);
  await page.unroute(`**/api/items/${item.id}`);

  // A point just written is ticked once its text is saved.
  await page.route(`**/api/items/${item.id}`, async (route) => {
    if (route.request().method() === "PATCH") await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  await text.fill("- [ ] Just written");
  await sheet.getByRole("button", { name: "Preview" }).click();
  await sheet.getByRole("checkbox").click();
  await expect.poll(() => detailsOf(item.id)).toBe("- [x] Just written");
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  await page.unroute(`**/api/items/${item.id}`);
  await sheet.getByRole("button", { name: "Write" }).click();

  // More than ticks changed: the user is asked, as before.
  await text.fill("Mine");
  await api("PATCH", `/items/${item.id}`, { details: "Theirs" });
  await page.waitForTimeout(200);
  await text.blur();
  await expect(sheet.getByRole("alert")).toContainText("Changed elsewhere");
  expect(await detailsOf(item.id)).toBe("Theirs");
});
