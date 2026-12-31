/**
 * An item's thread against the built server (`pnpm -r build` first): handoffs, questions and notes arrive live, are
 * answered and deleted, and the questions for the user wait on Home. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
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
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${scheme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

let storefront: Made;
let till: Made;
const leave = (item: Made, body: Record<string, unknown>) => api("POST", `/items/${item.id}/messages`, body);
const add = (project: Made, title: string, more: Record<string, unknown> = {}) => api("POST", "/items", { projectId: project.id, title, ...more });

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-threads-")));
  for (const name of ["storefront", "till"]) mkdirSync(path.join(home, "ws", name), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data"), SLATE_NO_UPDATE_CHECK: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then(async (r) => ((await r.json()) as { pid: number }).pid === server.pid, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const { id: workspaceId } = await api("POST", "/workspaces", { name: "studio", rootPath: path.join(home, "ws") });
  storefront = await api("POST", "/projects", { workspaceId, name: "storefront", path: path.join(home, "ws", "storefront") });
  till = await api("POST", "/projects", { workspaceId, name: "till", path: path.join(home, "ws", "till") });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("a handoff and a question arrive live, are answered in place, and a note is written and deleted", async ({ page }) => {
  const item = await add(storefront, "Import last year's orders", { status: "in_motion", details: "Read the old shop's export and make orders of it." });
  await page.goto(`${base}/${storefront.key}/board?item=${item.key}`);
  const thread = page.getByRole("region", { name: "Thread" });
  await expect(thread.getByText("Nothing here yet.")).toBeVisible();

  const handoff = await leave(item, {
    kind: "handoff",
    name: "importer",
    handoff: { done: "Reads the export; **412 orders** come through.", left: "Refunds, and the tests for them.", watchOut: "The dates have no time zone: they are Paris time.\n![x](http://127.0.0.1:1/x.png)", branch: "slate/import-orders", commit: "3f9c2ab" },
  });
  const question = await leave(item, { kind: "question", name: "importer", text: "Eleven orders have no email address. Skip them, or import them without one?" });
  const row = (m: Made) => thread.locator(`[data-message="${m.key}"]`);
  await expect(row(handoff)).toContainText("412 orders");
  await expect(row(handoff)).toContainText("slate/import-orders");
  // What an agent wrote makes the page ask no address for anything.
  await expect(row(handoff).locator("img")).toHaveCount(0);
  await expect(row(question)).toContainText("for you, open");
  await expect(page.locator(`[data-card-id="${item.id}"]`).getByRole("img", { name: "1 open question" })).toBeVisible();
  // Under the details and the relationships, wherever Strata puts those.
  const top = (selector: string) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().top);
  expect(await top('section[aria-label="Thread"]')).toBeGreaterThan(await top(".st-relations"));
  await row(question).getByRole("button", { name: "Answer…" }).scrollIntoViewIfNeeded();
  await shots(page, "thread");

  // By keyboard; one refused by an empty field stays.
  await row(question).getByRole("button", { name: "Answer…" }).press("Enter");
  const answer = row(question).getByRole("textbox", { name: `Answer to ${question.key}` });
  await expect(answer).toBeFocused();
  await expect(row(question).getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(row(question).getByRole("button", { name: "Answer…" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Import them without one.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(row(question)).toContainText("Answered by you ·");
  await expect(row(question)).toBeFocused();
  await expect(row(question)).toContainText("Import them without one.");
  await expect(page.locator(`[data-card-id="${item.id}"]`).getByRole("img", { name: /open question/ })).toHaveCount(0);

  await thread.getByRole("button", { name: "Note", exact: true }).click();
  await thread.getByRole("textbox", { name: "Note" }).fill("The old shop goes offline in March.");
  // While it is being sent, no words can be added that would go with the field.
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route("**/messages", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await thread.getByRole("button", { name: "Add note" }).click();
  await expect(thread.getByRole("textbox", { name: "Note" })).not.toBeEditable();
  await expect(thread.getByRole("button", { name: "Question", exact: true })).toBeDisabled();
  send();
  const note = thread.locator("li", { hasText: "goes offline in March" });
  await expect(note).toContainText("You");
  await expect(thread.getByRole("textbox")).toHaveCount(0);
  await shots(page, "answered");
  await note.getByRole("button", { name: /^Delete/ }).click();
  await page.keyboard.press("Escape");
  await expect(note.getByRole("button", { name: /^Delete/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await note.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(note).toHaveCount(0);
});

test("a question the user asks is for an agent, and what is being written outlasts news", async ({ page }) => {
  const item = await add(storefront, "Returns form");
  await page.goto(`${base}/${storefront.key}/board?item=${item.key}`);
  const thread = page.getByRole("region", { name: "Thread" });
  await thread.getByRole("button", { name: "Question", exact: true }).click();
  await thread.getByRole("textbox", { name: "Question" }).fill("Why three steps?");
  for (let i = 0; i < 9; i++) await leave(item, { text: `Step ${i}` });
  await expect(thread.getByText("Step 8")).toBeVisible();
  await expect(thread.getByText("Step 1")).toHaveCount(0);
  await thread.getByRole("button", { name: "Show all 9 messages" }).click();
  await expect(thread.getByRole("heading")).toBeFocused();
  await expect(thread.getByText("Step 1")).toBeVisible();
  // Its button closes an empty one only.
  await thread.getByRole("button", { name: "Question", exact: true }).click();
  await expect(thread.getByRole("textbox")).toBeFocused();
  await expect(thread.getByRole("textbox")).toHaveValue("Why three steps?");
  await thread.getByRole("button", { name: "Ask" }).click();
  await expect(thread.locator("li", { hasText: "Why three steps?" })).toContainText("for an agent, open");
  await page.goto(base);
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  await expect(page.getByText("Why three steps?")).toHaveCount(0);
});

test("an answer being written outlasts a reload of the card and the question's end; no name passes for the user's", async ({ page }) => {
  const item = await add(storefront, "Backups");
  const question = await leave(item, { kind: "question", name: "You", text: "Delete the old backups?" });
  await page.goto(`${base}/${storefront.key}/board?item=${item.key}`);
  const row = page.locator(`[data-message="${question.key}"]`);
  await expect(row).toContainText("You (terminal or script)");
  await row.getByRole("button", { name: "Answer…" }).click();
  await row.getByRole("textbox").fill("Keep the last three.");

  // Moved here from a card that changed elsewhere: a conflict, and the card is drawn anew.
  await page.route(`**/api/items/${item.id}/move`, async (route) => {
    await api("PATCH", `/items/${item.id}`, { title: "Old backups" });
    await route.continue();
  });
  await page.getByRole("complementary", { name: "Item" }).getByLabel("Status").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("button", { name: "Reload" })).toHaveCount(0);
  await expect(row.getByRole("textbox")).toHaveValue("Keep the last three.");

  await api("POST", `/messages/${question.id}/resolve`, { answer: "Yes", name: "You" });
  await expect(row).toContainText("Answered by You (terminal or script)");
  await row.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("was resolved already");
  await expect(row.getByRole("textbox")).toBeFocused();
  await expect(row.getByRole("textbox")).toHaveValue("Keep the last three.");
  await row.getByRole("button", { name: "Cancel" }).click();
  await expect(row.getByRole("textbox")).toHaveCount(0);
});

test("in a long thread, a question answered or being answered stays in place", async ({ page }) => {
  const item = await add(storefront, "Long talk");
  const [here, elsewhere] = [await leave(item, { kind: "question", text: "Blue or green?" }), await leave(item, { kind: "question", text: "Large or small?" })];
  for (let i = 0; i < 8; i++) await leave(item, { text: `Note ${i}` });
  await page.goto(`${base}/${storefront.key}/board?item=${item.key}`);
  const row = (m: Made) => page.locator(`[data-message="${m.key}"]`);
  await expect(page.getByRole("button", { name: "Show all 10 messages" })).toBeVisible();
  await row(here).getByRole("button", { name: "Resolve without an answer" }).click();
  await expect(row(here)).toContainText("resolved");
  await expect(row(here)).toBeFocused();
  await row(elsewhere).getByRole("button", { name: "Answer…" }).click();
  await page.keyboard.type("Sma");
  await api("POST", `/messages/${elsewhere.id}/resolve`, { answer: "Large" });
  await expect(row(elsewhere)).toContainText("Answered by");
  await page.keyboard.type("ll");
  await expect(row(elsewhere).getByRole("textbox")).toHaveValue("Small");
  await row(elsewhere).getByRole("button", { name: "Cancel" }).click();
  await expect(row(elsewhere)).toBeFocused();
});

test("the user lets agents wait on a card, sees what is left of it, and turns it off", async ({ page }) => {
  const item = await add(storefront, "Export the orders");
  const wait = (body: Record<string, unknown>) => api<{ arrived: unknown[]; after: number }>("POST", `/items/${item.id}/wait`, body);
  await page.goto(`${base}/p/${storefront.key}?item=${item.key}`);
  const line = page.getByRole("region", { name: "Thread" }).locator("[data-wakes]");
  await expect(line).toContainText("may not wait");
  await line.getByRole("button", { name: "Allow" }).press("Enter");
  await expect(line).toContainText("6 wake-ups left");
  await expect(line.getByRole("button", { name: "Turn off" })).toBeFocused();
  const waits = wait({ seconds: 20, after: 0 });
  await leave(item, { kind: "handoff", handoff: { done: "a", left: "b" }, name: "exporter" });
  expect((await waits).arrived).toHaveLength(1);
  await expect(line).toContainText("5 wake-ups left");
  await line.scrollIntoViewIfNeeded();
  await shots(page, "waiting");
  for (let i = 0; i < 5; i++) await wait({ seconds: 0, after: 0 });
  await expect(line).toContainText("No wake-ups are left");
  await line.getByRole("button", { name: "Allow more" }).click();
  await expect(line).toContainText("6 wake-ups left");
  await line.getByRole("button", { name: "Turn off" }).click();
  await expect(line).toContainText("may not wait");
  await expect(line.getByRole("button", { name: "Allow" })).toBeFocused();
});

test("the questions for the user wait on Home, across projects, until they are answered", async ({ page }) => {
  const first = await add(storefront, "Gift cards");
  const second = await add(till, "Print the receipt");
  const asked = await leave(first, { kind: "question", name: "shop agent", text: "Should a gift card expire after two years, as the terms say, or never?" });
  await page.goto(base);
  const waiting = page.getByRole("region", { name: /Waiting for you/ });
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  const other = await leave(second, { kind: "question", name: "till agent", text: "Which printer do you have in the shop? The driver differs between the 80 mm and the 58 mm one." });
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
  await expect(waiting.getByRole("listitem").first()).toContainText("Gift cards · storefront · shop agent");
  const line = page.locator(`[data-project-id="${till.id}"]`);
  await expect(line).toContainText("1 question");
  await expect(line).not.toContainText("Clear");
  await shots(page, "home");
  await api("POST", `/messages/${asked.id}/resolve`, { answer: "Never" });
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  await waiting.getByRole("button").click();
  await expect(page.locator(`[data-message="${other.key}"]`)).toContainText("Which printer");
  await expect(page).toHaveURL(new RegExp(`/${till.key}/board\\?item=`));

  // Done with it open: said, and the card shows it.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("a question in its thread is still open")).toBeVisible();
});

test("inside a project, its own questions come first on Overview, and the sidebar counts every project's", async ({ page }) => {
  const { questions } = await api<{ questions: Made[] }>("GET", "/questions");
  for (const q of questions) await api("POST", `/messages/${q.id}/resolve`, {});
  const mine = await add(storefront, "Sell in two currencies");
  const other = await add(till, "Open the drawer");
  await page.goto(`${base}/${storefront.key}`);
  const waiting = page.getByRole("region", { name: /Waiting for you/ });
  await expect(page.getByRole("heading", { name: /Ready to check/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "All projects", exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);

  const asked = await leave(mine, { kind: "question", name: "shop agent", text: "Round the converted price up to the next 0.05, or show it to the cent?" });
  await leave(other, { kind: "question", name: "till agent", text: "Does the drawer open for a card payment too?" });
  const all = page.getByRole("button", { name: "All projects, 2 questions waiting for you" });
  await expect(all).toBeVisible();
  await expect(waiting.getByRole("listitem")).toHaveCount(1);
  await expect(waiting).toContainText("Sell in two currencies · shop agent");
  expect((await waiting.boundingBox())!.y).toBeLessThan((await page.getByRole("heading", { name: /Ready to check/ }).boundingBox())!.y);
  await shots(page, "overview");

  // Folded, and on a phone, it is still there.
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  const folded = page.getByRole("button", { name: "2 questions waiting for you", exact: true });
  await expect(folded).toBeVisible();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "folded.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  const open = page.getByRole("button", { name: /^Open navigation · .*, 2 questions waiting for you$/ });
  await expect(open.locator("[data-waiting]")).toBeVisible();
  await open.click();
  await expect(all).toBeVisible();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "phone-menu.png") });
  await page.getByRole("button", { name: "Close menu" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });

  // Answered where a click leads, over Overview: the section goes, and the other project's is still counted.
  await waiting.getByRole("button").click();
  const message = page.locator(`[data-message="${asked.key}"]`);
  await message.getByRole("button", { name: "Answer…" }).click();
  await page.keyboard.type("To the cent");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(message).toContainText("To the cent");
  await expect(waiting).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "1 question waiting for you", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "1 question waiting for you", exact: true }).click();
  await expect(waiting).toContainText("Does the drawer open");
});

test("the project's own messages: a page to write and answer on, counted in the sidebar and listed on Home", async ({ page }) => {
  const onProject = (body: Record<string, unknown>) => api("POST", `/projects/${till.id}/messages`, body);
  await page.goto(`${base}/${till.key}/messages`);
  const messages = page.getByRole("region", { name: "Messages" });
  await expect(messages.getByText("Nothing here yet.")).toBeVisible();
  const nav = page.getByRole("button", { name: /^Messages/ });

  await onProject({ name: "deploy", text: "The staging till moved to **stage-2**. The old address answers until Friday." });
  const question = await onProject({ kind: "question", name: "deploy", text: "May I freeze main while the receipts migration runs?" });
  await onProject({ kind: "question", to: "agent", name: "receipts", text: "Is anyone still using the old printer driver?" });
  const row = messages.locator(`[data-message="${question.key}"]`);
  await expect(row).toContainText("for you, open");
  await expect(nav).toHaveAccessibleName("Messages, 1 question waiting for you");
  await shots(page, "project-messages");

  // What is being written outlasts another page.
  await messages.getByRole("button", { name: "Note", exact: true }).click();
  await messages.getByRole("textbox", { name: "Note" }).fill("Receipts are frozen until noon.");
  await page.getByRole("button", { name: "Statistics" }).click();
  await expect(messages).toHaveCount(0);
  await nav.click();
  await expect(messages.getByRole("textbox", { name: "Note" })).toHaveValue("Receipts are frozen until noon.");
  await messages.getByRole("button", { name: "Add note" }).click();
  await expect(messages.locator("li", { hasText: "frozen until noon" })).toContainText("You");
  await expect(messages.getByRole("heading", { name: "Messages" })).toBeFocused();

  await page.goto(`${base}/${till.key}`);
  await expect(page.getByRole("region", { name: /Waiting for you/ })).toContainText("On the project");
  await page.goto(base);
  const waiting = page.getByRole("region", { name: /Waiting for you/ }).getByRole("button", { name: /May I freeze main/ });
  await expect(waiting).toContainText("till");
  await shots(page, "home-project-question");
  await waiting.click();
  await expect(page).toHaveURL(`${base}/${till.key}/messages`);
  await row.getByRole("button", { name: "Answer…" }).click();
  await page.keyboard.type("Yes, for an hour.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(row).toContainText("Answered by you");
  await expect(nav).toHaveAccessibleName("Messages");
});
