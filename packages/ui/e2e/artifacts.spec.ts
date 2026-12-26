/**
 * The Artifacts tab against the built server (`pnpm -r build` first): an agent makes and rewrites an artifact over MCP
 * while the page is open. SLATE_E2E_SHOTS=<dir> also saves light, dark and phone screenshots there.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const BIN = fileURLToPath(new URL("../../cli/dist/bin.js", import.meta.url));
const SHOTS = process.env.SLATE_E2E_SHOTS;
let server: ChildProcess;
let home: string;
let base: string;
let projectId: string;
let itemId: string;
let itemKey: string;

/** A save the server answers that it could not make; one it does not answer is sent again (server-away.spec.ts). */
const BROKEN = { status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "disk I/O error" } }) };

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

/** A tool call as an agent makes it: over the server's MCP endpoint. */
async function mcp<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  const result = JSON.parse(data).result as { isError?: boolean; content: { text: string }[] };
  if (result.isError) throw new Error(`${name}: ${result.content[0]!.text}`);
  return JSON.parse(result.content[0]!.text) as T;
}

const PLAN = `# Launch plan

The store opens on **3 March**. Three things have to be true before then.

## Checklist

- [x] Payment provider approved
- [ ] Shipping rates for the EU
- [ ] Returns policy reviewed

## Carriers compared

| Carrier | EU, 2 kg | Tracking | Pickup |
| --- | --- | --- | --- |
| Colis Privé | 6.90 € | Yes | Next day |
| DHL | 9.40 € | Yes | Same day |

## Open questions

1. Do we ship to Switzerland on day one?
2. Who answers returns mail in the first week?

\`\`\`sh
pnpm run rates --zone eu --max-weight 2
\`\`\`

## How an order moves

\`\`\`mermaid
flowchart LR
  Shop -->|charge| Provider[Payment provider]
  Provider -->|paid| Carrier
\`\`\`

\`\`\`ts
// The cheapest carrier under two kilos.
const rate: number = 6.9;
export const label = "Colis Privé";
\`\`\`

> [!WARNING]
> Rates change on 1 March.

\`\`\`
sequenceDiagram
  Shop->>Carrier: Pick up at four
\`\`\`
`;

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-artifacts-")));
  const repo = path.join(home, "ws", "shop");
  mkdirSync(repo, { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "shop", path: repo })).id;
  const item = await api<{ id: string; key: string }>("POST", "/items", { projectId, title: "Plan the launch", status: "in_motion" });
  itemId = item.id;
  itemKey = item.key;
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("an artifact an agent makes appears as a tab, opens on its own page and follows each write", async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}`);
  const tab = page.getByRole("button", { name: "Artifacts", exact: true });
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toBeVisible();
  await expect(tab).toHaveCount(0);

  // The agent writes; the tab arrives without a reload.
  const made = await mcp<{ id: string; key: string; revision: number }>("create_artifact", { project_id: projectId, item_id: itemKey, title: "Launch plan", content: PLAN });
  expect(made.key).toMatch(/^[A-Z]{2,5}-A1$/);
  await mcp("create_artifact", { project_id: projectId, title: "Carrier research", content: "Notes so far.\n" });
  await tab.click();
  await expect(page).toHaveURL(/\/artifacts$/);
  const rows = page.getByRole("list", { name: "Artifacts" }).getByRole("button");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Carrier research");
  await expect(rows.first()).toContainText("Not on an item");
  await expect(rows.nth(1)).toContainText("Launch plan");
  await expect(rows.nth(1)).toContainText(`${itemKey} Plan the launch`);
  await expect(rows.nth(1)).toContainText("Revision 1, by an agent");
  // A grid of cards, not one squeezed row: the artifact bar's class names once overrode the index's.
  expect(await page.getByRole("list", { name: "Artifacts" }).evaluate((el) => getComputedStyle(el).display)).toBe("grid");
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, "artifacts-list-light.png") });
  }

  await rows.nth(1).click();
  // The page's address and facts carry its key, the name to call it by.
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}$`));
  const doc = page.getByRole("article", { name: "Launch plan" });
  await expect(doc.getByRole("button", { name: `Copy key ${made.key}` })).toBeVisible();
  // An open artifact has the window to itself: slate's sidebar and search are gone, and Back or Esc returns to them.
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Search and commands" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/artifacts$/);
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toBeVisible();
  await rows.nth(1).click();
  await expect(doc).toBeVisible();
  // The document's own first heading repeats the title, so it shows once.
  await expect(doc.getByRole("heading", { name: "Launch plan" })).toHaveCount(1);
  await expect(doc.getByRole("cell", { name: "Colis Privé" })).toBeVisible();
  await expect(doc).toContainText("Revision 1");
  await expect(doc.getByRole("checkbox")).toHaveCount(3);
  // The document is more than text: a Mermaid block is drawn, code is highlighted and can be copied, an alert is a callout.
  await expect(doc.locator("svg").getByText("Payment provider")).toBeVisible();
  // The viewer has one bar: the switch, the zoom controls, Copy and Download.
  const viewer = doc.locator("div", { has: page.getByRole("group", { name: "Show as" }) }).filter({ hasText: "Payment provider" }).last();
  const bar = viewer.getByRole("group", { name: "Show as" }).locator("..");
  await expect(bar.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Copy" })).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await viewer.screenshot({ path: path.join(SHOTS, "diagram-bar.png") });
  }
  const download = page.waitForEvent("download");
  await bar.getByRole("button", { name: "SVG" }).click();
  expect((await download).suggestedFilename()).toBe("diagram.svg");
  await bar.getByRole("button", { name: "Code" }).click();
  await expect(viewer.locator("pre")).toContainText("flowchart LR");
  await expect(bar.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Copy" })).toBeVisible();
  await bar.getByRole("button", { name: "Diagram" }).click();
  // (A block that opens a diagram is drawn even without the mermaid tag.)
  await expect(doc.locator("svg").getByText("Pick up at four")).toBeVisible();
  const code = doc.locator("pre", { hasText: "const rate" });
  await expect(code.locator(".hljs-keyword").first()).toHaveText("const");
  await expect(code.locator(".hljs-comment")).toHaveText("// The cheapest carrier under two kilos.");
  await expect(doc.getByRole("button", { name: "Copy code" })).toHaveCount(2);
  await expect(doc.locator('aside[data-callout="warning"]')).toContainText("Warning");
  await expect(doc.locator('aside[data-callout="warning"]')).toContainText("Rates change on 1 March.");
  await expect(doc).not.toContainText("[!WARNING]");
  // Its headings make an outline beside it, which scrolls to them.
  const outline = doc.getByRole("navigation", { name: "Outline" });
  await expect(outline.getByRole("button")).toHaveText(["Checklist", "Carriers compared", "Open questions", "How an order moves"]);
  await outline.getByRole("button", { name: "How an order moves" }).click();
  await expect(doc.getByRole("heading", { name: "How an order moves" })).toBeInViewport();
  await expect(outline.getByRole("button", { name: "How an order moves" })).toHaveAttribute("aria-current", "location");
  await outline.getByRole("button", { name: "Checklist" }).click();
  await expect(doc.getByRole("heading", { name: "Checklist" })).toBeInViewport();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-page-light.png"), fullPage: true });

  // An edit in place: the open page shows it, and says so.
  await mcp("update_artifact", { artifact_id: made.id, edits: [{ old: "- [ ] Shipping rates for the EU", new: "- [x] Shipping rates for the EU: Colis Privé" }], note: "Rates settled" });
  // (The card's acceptance: within a second of the write.)
  await expect(doc).toContainText("Shipping rates for the EU: Colis Privé", { timeout: 1000 });
  await expect(doc).toContainText("Updated to revision 2");
  await expect(doc.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(doc).toContainText("Revision 2", { timeout: 6000 });
  // The user ticks a task in the document: its markdown changes, as a revision of theirs.
  await doc.getByRole("listitem").filter({ hasText: "Returns policy reviewed" }).getByRole("checkbox").check();
  await expect(doc.getByRole("checkbox", { checked: true })).toHaveCount(3);
  await expect
    .poll(async () => api<{ content: string; author: string; revision: number }>("GET", `/artifacts/${made.id}`))
    .toMatchObject({ author: "user", revision: 3, content: expect.stringContaining("- [x] Returns policy reviewed") });

  // Its item opens from the page, and lists it back.
  await doc.getByRole("button", { name: itemKey, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}\\?item=${itemKey}$`));
  const field = page.getByRole("region", { name: "Artifacts" });
  await expect(field.getByRole("button")).toHaveText(/Launch plan/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-item-light.png") });
  await page.keyboard.press("Escape");
  await page.goto(`${base}/?project=${projectId}&view=board&item=${itemId}`);
  await page.getByRole("region", { name: "Artifacts" }).getByRole("button", { name: /Launch plan/ }).click();
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}$`));

  await expect(page.locator('aside[aria-label="Item"]')).toHaveCount(0); // the item panel has slid away
  if (SHOTS) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.screenshot({ path: path.join(SHOTS, "artifacts-page-dark.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOTS, "artifacts-page-phone.png"), fullPage: true });
    await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // Deleted elsewhere while open: back to the list; the last one gone, the tab goes too.
  await mcp("delete_artifact", { artifact_id: made.key, confirm: true });
  await expect(page.getByRole("list", { name: "Artifacts" }).getByRole("button")).toHaveCount(1);
  await page.getByRole("list", { name: "Artifacts" }).getByRole("button").click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("menuitem", { name: "Yes" }).click();
  await expect(page.getByRole("button", { name: "Artifacts", exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/artifacts/);
  expect(await api<unknown[]>("GET", `/projects/${projectId}/artifacts`)).toEqual([]);
});

test("an open artifact whose list fails to load says so and recovers, instead of a blank page", async ({ page }) => {
  const made = await mcp<{ key: string }>("create_artifact", { project_id: projectId, title: "Never blank", content: "Still here.\n" });
  const key = (await (await fetch(`${base}/api/projects/${projectId}`)).json()).key as string;
  let fail = true;
  await page.route(`**/api/projects/${projectId}/artifacts`, (route) => (fail ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable", message: "The server is restarting" } }) }) : route.continue()));
  await page.goto(`${base}/${key}/artifacts/${made.key}`);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("The artifacts did not load");
  await expect(alert).toContainText("The server is restarting");
  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Still here.")).toBeVisible();
});

test("an artifact's history shows what each revision changed, restores one, and the user's edit is a revision too", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, title: "Notes", content: "# Notes\n\nalpha\nbeta\ngamma\n" });
  await mcp("update_artifact", { artifact_id: made.id, edits: [{ old: "beta", new: "BETA" }], note: "Shout the second" });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Notes" });
  await expect(doc).toContainText("BETA");

  // The revision in the facts opens the history; Changes shows the lines a revision added and removed.
  await doc.getByRole("button", { name: "Revision 2" }).click();
  const history = doc.getByRole("complementary", { name: "History" });
  const kept = history.getByRole("listitem");
  await expect(kept).toHaveCount(2);
  await expect(kept.first()).toContainText("Revision 2");
  await expect(kept.first()).toContainText("Current");
  await expect(kept.first()).toContainText("by an agent: Shout the second");
  await doc.getByRole("radio", { name: "Changes" }).click();
  await expect(doc).toContainText("1 line added, 1 line removed, against revision 1.");
  const changed = doc.getByRole("group", { name: "Changed lines" });
  await expect(changed.locator('[data-kind="del"]')).toHaveText("−Removed: beta");
  await expect(changed.locator('[data-kind="add"]')).toHaveText("+Added: BETA");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-changes-light.png") });

  // An earlier revision, as it was; restoring it makes a new revision by the user.
  await kept.nth(1).getByRole("button").click();
  await expect(doc).toContainText("This is revision 1. The current one is revision 2.");
  await expect(doc).toContainText("The first revision: 5 lines.");
  await expect(doc.getByRole("button", { name: "Edit" })).toBeDisabled();
  await doc.getByRole("radio", { name: "Document" }).click();
  await expect(doc.locator("p", { hasText: "alpha" })).toContainText("beta");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-history-light.png") });
  await doc.getByRole("button", { name: "Restore this revision" }).click();
  await expect(kept).toHaveCount(3);
  await expect(kept.first()).toContainText("by you: Restored revision 1");
  await expect(doc).not.toContainText("This is revision 1");
  await expect(doc.getByTitle("Show or hide the history")).toHaveText(/revision 3$/i);
  // Esc steps back once: out of the history, and the artifact stays open.
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
  await expect(page).toHaveURL(/\/artifacts\/[A-Z]+-A\d+$/);
  await expect(doc).toBeVisible();

  // The user edits; an agent writes meanwhile; the page says so, and saving goes over it knowingly.
  await doc.getByRole("button", { name: "Edit" }).click();
  await expect(doc.getByRole("textbox", { name: "Content" })).toHaveValue("# Notes\n\nalpha\nbeta\ngamma\n");
  await expect(doc.getByRole("button", { name: "Save" })).toBeDisabled();
  await doc.getByRole("textbox", { name: "Title" }).fill("Field notes");
  await doc.getByRole("textbox", { name: "Content" }).fill("# Field notes\n\nalpha\nbeta\ngamma\ndelta\n");
  // What the text makes shows beside it, and leaving with the edit unsaved asks first.
  await expect(doc.getByLabel("Preview")).toContainText("delta");
  await doc.getByRole("button", { name: "Back to artifacts" }).click();
  await expect(doc).toContainText("Your edit is not saved.");
  await doc.getByRole("button", { name: "Keep editing" }).click();
  await expect(doc.getByRole("textbox", { name: "Content" })).toHaveValue(/delta/);
  await mcp("update_artifact", { artifact_id: made.id, content: "# Notes\n\nan agent got here first\n" });
  await expect(doc).toContainText("Rewritten by an agent while you were editing: it is now at revision 4.");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-edit-light.png") });
  await doc.getByRole("button", { name: "Save over revision 4" }).click();
  const saved = page.getByRole("article", { name: "Field notes" });
  await expect(saved.getByRole("heading", { name: "Field notes" })).toHaveCount(1);
  await expect(saved).toContainText("delta");
  await expect(saved.getByTitle("Show or hide the history")).toHaveText(/revision 5$/i);
  await expect(saved).toContainText("by you");
  expect(await api("GET", `/artifacts/${made.id}`)).toMatchObject({ title: "Field notes", revision: 5, author: "user", content: "# Field notes\n\nalpha\nbeta\ngamma\ndelta\n" });
  if (SHOTS) {
    await saved.getByTitle("Show or hide the history").click();
    await saved.getByRole("radio", { name: "Changes" }).click();
    await expect(saved).toContainText("against revision 4");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.screenshot({ path: path.join(SHOTS, "artifacts-changes-dark.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOTS, "artifacts-history-phone.png"), fullPage: true });
  }
});

test("a note an agent makes a web page keeps its history: each revision shows, compares and restores as what it was", async ({ page }) => {
  const made = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, title: "How it fits", content: "# How it fits\n\nin words\n" });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "How it fits" });
  await expect(doc).toContainText("in words");
  // The open page follows the change.
  await mcp("update_artifact", { artifact_id: made.id, kind: "html", content: "<!doctype html><body><h1>As a page</h1></body>", note: "Interactive now" });
  await expect(doc.getByRole("link", { name: "Open in a tab" })).toBeVisible();
  await expect(doc.locator("iframe").first().contentFrame().getByRole("heading", { name: "As a page" })).toBeVisible();

  await doc.getByRole("button", { name: "Revision 2" }).click();
  const kept = doc.getByRole("complementary", { name: "History" }).getByRole("listitem");
  await expect(kept.first()).toContainText("Web page");
  await expect(kept.first()).toContainText("by an agent: Interactive now");
  await expect(kept.nth(1)).toContainText("Markdown");
  await doc.getByRole("radio", { name: "Changes" }).click();
  await expect(doc).toContainText("Kind: Markdown became Web page.");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-kind-changes.png") });

  await doc.getByRole("radio", { name: "Document" }).click();
  await kept.nth(1).getByRole("button").click();
  await expect(doc).toContainText("This is revision 1.");
  await expect(doc.locator("p", { hasText: "in words" })).toBeVisible();
  await expect(doc.locator("iframe")).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-kind-history.png") });
  await doc.getByRole("button", { name: "Restore this revision" }).click();
  await expect(kept).toHaveCount(3);
  await expect(doc.getByRole("button", { name: "Edit" })).toBeEnabled();
  expect(await api("GET", `/artifacts/${made.id}`)).toMatchObject({ key: made.key, kind: "markdown", revision: 3 });

  // A draft begun on the document stays one when the artifact becomes a page meanwhile.
  await page.keyboard.press("Escape");
  await doc.getByRole("button", { name: "Edit" }).click();
  await doc.getByRole("textbox", { name: "Content" }).fill("# How it fits\n\nin my words\n");
  await mcp("update_artifact", { artifact_id: made.id, kind: "html", content: "<h1>Again</h1>" });
  await expect(doc).toContainText("it is now at revision 4, and a web page.");
  await doc.getByRole("button", { name: "Save over revision 4" }).click();
  await expect(doc.locator("p", { hasText: "in my words" })).toBeVisible();
  expect(await api("GET", `/artifacts/${made.id}`)).toMatchObject({ kind: "markdown", revision: 5, content: "# How it fits\n\nin my words\n" });
});

test("a change the page was saving when an agent made the artifact another kind is dropped, and the page says so", async ({ page }) => {
  const NOTE = "# Now a document\n\nwritten by the agent\n";
  const open = async (kind: string, title: string, content: string) => {
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content });
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    return { id: made.id, doc: page.getByRole("article", { name: title }) };
  };
  const becomesNote = (id: string) => mcp("update_artifact", { artifact_id: id, kind: "markdown", content: NOTE });
  const dropped = async (id: string, doc: ReturnType<typeof page.getByRole>) => {
    await expect(doc.getByRole("alert")).toContainText("This became a document while you were changing it, so your last change was not saved.");
    await expect(doc.locator("p", { hasText: "written by the agent" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(await api("GET", `/artifacts/${id}`)).toMatchObject({ kind: "markdown", content: NOTE, revision: 2, author: "agent" });
  };
  /** Holds the page's first save until `release`, so the artifact changes while it is on its way. */
  const held = async (id: string) => {
    let release!: () => void;
    let arrived!: () => void;
    const go = new Promise<void>((r) => (release = r));
    const sent = new Promise<void>((r) => (arrived = r));
    await page.route(`**/api/artifacts/${id}`, async (route) => {
      if (route.request().method() === "PATCH") {
        arrived();
        await go;
      }
      await route.continue();
    });
    return { release, sent };
  };

  // A canvas saves a moment after the last stroke, or as it leaves the page, which the change of kind makes it do.
  const canvas = await open("canvas", "Drawn on", JSON.stringify({ elements: [{ id: "a", type: "rectangle", x: 0, y: 0, width: 80, height: 40 }] }));
  const surface = canvas.doc.locator("canvas.interactive");
  await expect(surface).toBeVisible();
  await page.waitForTimeout(1500);
  const box = (await surface.boundingBox())!;
  await canvas.doc.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
  await page.mouse.move(box.x + 360, box.y + box.height - 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 480, box.y + box.height - 90, { steps: 6 });
  await page.mouse.up();
  await becomesNote(canvas.id);
  await dropped(canvas.id, canvas.doc);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-kind-dropped.png") });

  const web = await open("html", "Edited page", "<h1>Welcome</h1>");
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const page1 = await held(web.id);
  await frame.locator("h1").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Hello there");
  await page.keyboard.press("Enter");
  await page1.sent;
  await becomesNote(web.id);
  // The document is shown as it is, not with the page's text over it.
  await expect(web.doc.locator("p", { hasText: "written by the agent" })).toBeVisible();
  page1.release();
  await dropped(web.id, web.doc);

  const sheet = await open("sheet", "Filled in", JSON.stringify({ columns: ["Name"], rows: [["First"]] }));
  const grid = await held(sheet.id);
  await sheet.doc.locator('[data-cell="0:0"]').click();
  await page.keyboard.type("Typed");
  await page.keyboard.press("Enter");
  await grid.sent;
  await becomesNote(sheet.id);
  grid.release();
  await dropped(sheet.id, sheet.doc);

  const board = await open("design", "Boarded", JSON.stringify({ frames: [{ id: "seal", name: "Seal", content: "<svg viewBox='0 0 9 9'></svg>" }] }));
  await board.doc.locator('[data-frame="seal"]').getByRole("button", { name: /open on its own$/ }).click();
  const frames = await held(board.id);
  await board.doc.getByTitle("A variant of this frame, beside it on the board").click();
  await frames.sent;
  await becomesNote(board.id);
  frames.release();
  await dropped(board.id, board.doc);
});

test("what waits behind a save is dropped with it when the artifact has become another kind", async ({ page }) => {
  const NOTE = "# Now a document\n\nwritten by the agent\n";
  for (const kind of ["canvas", "design", "html"] as const) {
    const title = `Waiting ${kind}`;
    const content = {
      canvas: JSON.stringify({ elements: [] }),
      design: JSON.stringify({ frames: [{ name: "Dot", content: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle id="dot" cx="200" cy="200" r="60"/></svg>' }] }),
      html: "<h1>Welcome</h1>",
    }[kind];
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content });
    const sent: { expectedKind?: string }[] = [];
    let release!: () => void;
    const go = new Promise<void>((r) => (release = r));
    await page.route(`**/api/artifacts/${made.id}`, async (route) => {
      if (route.request().method() === "PATCH" && sent.push(JSON.parse(route.request().postData()!) as { expectedKind?: string }) === 1) await go;
      // The page still shows what it was while the changes are made: it hears of the new kind from the refusal.
      else if (route.request().method() === "GET" && sent.length > 0) await go;
      await route.continue();
    });
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    const doc = page.getByRole("article", { name: title });
    const becomes = () => mcp("update_artifact", { artifact_id: made.id, kind: "markdown", content: NOTE });
    if (kind === "canvas") {
      const surface = doc.locator("canvas.interactive");
      await expect(surface).toBeVisible();
      await page.waitForTimeout(500);
      const box = (await surface.boundingBox())!;
      await surface.click({ position: { x: 700, y: 300 } });
      for (const n of [0, 1]) {
        await page.keyboard.press("r");
        await page.mouse.move(box.x + 330 + n * 70, box.y + box.height - 200);
        await page.mouse.down();
        await page.mouse.move(box.x + 380 + n * 70, box.y + box.height - 150, { steps: 4 });
        await page.mouse.up();
        if (n === 0) await expect.poll(() => sent.length).toBe(1);
      }
      await page.waitForTimeout(1000); // The second stroke's save is waiting.
    } else if (kind === "design") {
      await doc.locator('[data-frame="dot"]').click();
      await page.getByTestId("svg-drawing").locator("circle#dot").click();
      for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
    } else {
      const frame = page.frameLocator('[data-testid="html-page"]');
      await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
      await frame.locator("h1").dblclick();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Hello there");
      await page.keyboard.press("Enter");
      await expect.poll(() => sent.length).toBe(1);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(frame.locator("h1")).toHaveText("Welcome");
    }
    await expect.poll(() => sent.length).toBe(1);
    await becomes();
    release();
    await expect(doc.getByRole("alert")).toContainText("This became a document while you were changing it, so your last change was not saved. The edits made right after it were not saved either.");
    await expect(doc.locator("p", { hasText: "written by the agent" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(sent.map((s) => s.expectedKind)).toEqual([kind]);
    expect(await api("GET", `/artifacts/${made.id}`)).toMatchObject({ kind: "markdown", content: NOTE, revision: 2, author: "agent" });
  }
});

test("tasks ticked one right after the other in a document are all kept", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, title: "Quick ticks", content: "- [ ] One\n- [ ] Two\n- [ ] Three\n" });
  const content = async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content;
  // Each save is answered a little late, after the next task is ticked.
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, 300));
    await route.fulfill({ response });
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Quick ticks" });
  const box = (name: string) => doc.getByRole("listitem").filter({ hasText: name }).getByRole("checkbox");
  await box("One").click();
  await box("Two").click();
  await page.waitForTimeout(350); // The first is answered, the second not yet.
  await box("Three").click();
  await page.waitForTimeout(1200);
  expect(await content()).toBe("- [x] One\n- [x] Two\n- [x] Three\n");
  await expect(doc.getByRole("checkbox", { checked: true })).toHaveCount(3);

  // Ticks made to text an agent has rewritten go to their tasks in the new text, which stays as it is otherwise.
  await page.unroute(`**/api/artifacts/${made.id}`);
  let rewrite!: () => void;
  const rewritten = new Promise<void>((r) => (rewrite = r));
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++sent === 1) await rewritten;
    await route.continue();
  });
  await box("One").uncheck();
  await box("Two").uncheck();
  await expect.poll(() => sent).toBe(1);
  await mcp("update_artifact", { artifact_id: made.id, content: "- [x] One\n- [x] Two\n- [x] Mine\n" });
  rewrite();
  await expect(box("Mine")).toBeChecked();
  await expect.poll(content).toBe("- [ ] One\n- [ ] Two\n- [x] Mine\n");
  await expect(doc.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("two tabs writing one page at once leave both their versions in the history", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Two tabs", content: "<h1>Welcome</h1><p>Body</p>" });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const write = async (text: string) => {
    const el = page.frameLocator('[data-testid="html-page"]').locator("h1");
    await el.dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(el).toHaveText(text);
  };
  const kept = async () => (await api<{ revision: number }[]>("GET", `/artifacts/${made.id}/revisions`)).map((r) => r.revision);
  await write("One");
  await expect.poll(kept).toEqual([2, 1]);
  await write("Two");
  await expect.poll(kept).toEqual([3, 1]);
  // Just before the next save arrives, which has not heard of it.
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH") await api("PATCH", `/artifacts/${made.id}`, { content: "<h1>Other tab</h1>" });
    await route.continue();
  });
  await write("Three");
  await expect.poll(kept).toEqual([5, 4, 3, 1]);
  expect((await api<{ content: string }>("GET", `/artifacts/${made.id}?revision=4`)).content).toBe("<h1>Other tab</h1>");
});

test("a sheet artifact is a grid an agent and the user both write in", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", {
    project_id: projectId,
    item_id: itemKey,
    kind: "sheet",
    title: "Carriers compared",
    content: JSON.stringify({
      columns: ["Carrier", { name: "EU, 2 kg", type: "number" }, "Tracked", "Notes"],
      rows: [
        ["Colis Privé", 6.9, true, "Cheapest. Pickup the next day, and a relay network for returns."],
        ["DHL", 9.4, true, null],
        ["La Poste", 8.15, false, "No tracking under 3 kg on the basic rate."],
      ],
    }),
  });
  const read = async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content) as { columns: { name: string; type: string }[]; rows: unknown[][] };
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Carriers compared" });
  const grid = doc.getByRole("grid", { name: "Sheet" });
  const cell = (row: number, column: number) => grid.locator(`[data-cell="${row}:${column}"]`);
  await expect(grid.getByRole("columnheader")).toHaveText(["Carrier", "EU, 2 kg", "Tracked", "Notes"]);
  await expect(cell(0, 0)).toHaveText("Colis Privé");
  await expect(cell(1, 1)).toHaveText("9.4");
  await expect(cell(0, 2).getByRole("checkbox")).toBeChecked();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "sheet-light.png") });

  // An agent changes a cell and adds a row: the open grid shows both.
  await mcp("update_artifact", { artifact_id: made.id, ops: [{ op: "set", row: 2, column: "Notes", value: "Same-day pickup" }, { op: "append", rows: [["Chronopost", 11.2, true]] }] });
  await expect(cell(1, 3)).toHaveText("Same-day pickup", { timeout: 1000 });
  await expect(cell(3, 0)).toHaveText("Chronopost");

  // The user edits a cell by a double click; a number column reads "9,90" as a number.
  await cell(1, 1).dblclick();
  const editor = grid.getByRole("textbox", { name: "EU, 2 kg, row 2" });
  await editor.fill("9,90");
  await editor.press("Enter");
  await expect(cell(1, 1)).toHaveText("9.9");
  await expect.poll(async () => (await read()).rows[1]![1]).toBe(9.9);
  // An agent reading it back sees the edit, and that the user made it.
  const seen = await mcp<{ content: string; author: string; revision: number; revisions: { revision: number; author: string }[] }>("read_artifact", { artifact_id: made.id, include_revisions: true });
  expect(seen.author).toBe("user");
  expect((JSON.parse(seen.content) as { rows: unknown[][] }).rows[1]![1]).toBe(9.9);
  expect(seen.revisions[0]).toMatchObject({ revision: seen.revision, author: "user" });
  // Enter moved to the cell below; typing replaces what it holds.
  await expect(cell(2, 1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("8.5");
  await page.keyboard.press("Tab");
  await expect(cell(2, 1)).toHaveText("8.5");
  await expect(cell(2, 2)).toHaveAttribute("aria-selected", "true");
  // Space ticks the checkbox under the active cell.
  await page.keyboard.press("Space");
  await expect(cell(2, 2).getByRole("checkbox")).toBeChecked();
  await expect.poll(async () => (await read()).rows[2]).toEqual(["La Poste", 8.5, true, "No tracking under 3 kg on the basic rate."]);

  // A pasted block lands from the active cell and adds the rows it needs.
  await cell(3, 0).click();
  await cell(3, 0).evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Chronopost Express\t12,5\tyes\nUPS\t13\tno\n");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(cell(4, 0)).toHaveText("UPS");
  await expect.poll(async () => (await read()).rows.slice(3)).toEqual([["Chronopost Express", 12.5, true, null], ["UPS", 13, false, null]]);

  // Rows and columns from the bar: a column is named as it is added, and its type set.
  await cell(0, 3).click();
  await doc.getByRole("button", { name: "Column", exact: true }).click();
  const name = grid.getByRole("textbox", { name: "Column name" });
  await expect(name).toHaveValue("Column 5");
  await name.fill("Pickup days");
  await name.press("Enter");
  await expect(grid.getByRole("columnheader")).toHaveText(["Carrier", "EU, 2 kg", "Tracked", "Notes", "Pickup days"]);
  await cell(0, 4).click();
  await doc.getByRole("combobox", { name: "Type of Pickup days" }).selectOption("number");
  await cell(0, 4).click();
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await cell(4, 0).click();
  await doc.getByRole("button", { name: "Row 5" }).click();
  await expect(grid.getByRole("row")).toHaveCount(5);
  await cell(1, 0).click();
  await doc.getByRole("button", { name: "Row", exact: true }).click();
  await expect(grid.getByRole("row")).toHaveCount(6);
  await expect(cell(2, 0)).toHaveAttribute("aria-selected", "true");
  // The new row's checkbox cell is an unticked box, ticked like any other.
  await expect(cell(2, 2).getByRole("checkbox")).not.toBeChecked();
  await cell(2, 2).getByRole("checkbox").check();
  await expect
    .poll(read)
    .toMatchObject({ columns: [{}, {}, {}, {}, { name: "Pickup days", type: "number" }], rows: [["Colis Privé", 6.9, true, expect.any(String), 1], ["DHL", 9.9, true, "Same-day pickup", null], [null, null, true, null, null], {}, {}] });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "sheet-edited-light.png") });

  // Its history is the same as a document's: an earlier revision is shown read-only, and Changes lists the rows.
  await doc.getByTitle("Show or hide the history").click();
  await doc.getByRole("complementary", { name: "History" }).getByRole("listitem").last().getByRole("button").click();
  await expect(doc).toContainText("This is revision 1.");
  await expect(grid).toHaveAttribute("aria-readonly", "true");
  await expect(cell(1, 1)).toHaveText("9.4");
  await expect(doc.getByRole("toolbar", { name: "Sheet" })).toHaveCount(0);
  await doc.getByRole("button", { name: "Back to current" }).click();
  await doc.getByRole("radio", { name: "Changes" }).click();
  await expect(doc.getByRole("group", { name: "Changed lines" })).toBeVisible();
  if (SHOTS) {
    await doc.getByRole("radio", { name: "Document" }).click();
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.screenshot({ path: path.join(SHOTS, "sheet-history-dark.png") });
    await doc.getByRole("button", { name: "Close history" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOTS, "sheet-phone.png") });
  }
});

test("edits to a sheet are applied in the order they were made, however long each takes to arrive", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", {
    project_id: projectId,
    kind: "sheet",
    title: "Edits in order",
    content: JSON.stringify({ columns: ["Name", { name: "Done", type: "checkbox" }], rows: [["First", true], ["Second", true]] }),
  });
  // The first edit is held on its way: a second one sent meanwhile would reach the server before it.
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++sent === 1) await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Edits in order" });
  const cell = (row: number, column: number) => doc.locator(`[data-cell="${row}:${column}"]`);
  await cell(0, 0).click();
  await doc.getByRole("button", { name: "Row", exact: true }).click();
  await cell(1, 1).getByRole("checkbox").check();
  // The tick is the new row's, not that of the row the insert pushes down.
  await expect.poll(async () => (JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content) as { rows: unknown[][] }).rows).toEqual([["First", true], [null, true], ["Second", true]]);
  await expect(cell(1, 1).getByRole("checkbox")).toBeChecked();

  // An edit that is refused takes the ones made after it along: their rows are counted with it in place.
  await page.unroute(`**/api/artifacts/${made.id}`);
  sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH" || ++sent > 1) return route.continue();
    await new Promise((r) => setTimeout(r, 500));
    await route.fulfill({ status: 400, json: { error: { code: "validation", message: "Refused for the test" } } });
  });
  await cell(0, 0).click();
  await doc.getByRole("button", { name: "Row", exact: true }).click();
  await cell(1, 0).click();
  await page.keyboard.type("Typed");
  await page.keyboard.press("Enter");
  await expect(doc.getByRole("alert")).toContainText("Refused for the test. The edits made right after it were not saved either.");
  await expect(doc.getByRole("row")).toHaveCount(4);
  await expect(cell(1, 0)).toHaveText("");
  expect(sent).toBe(1);
  // What comes next is saved as usual.
  await cell(1, 0).click();
  await page.keyboard.type("After");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content) as { rows: unknown[][] }).rows).toEqual([["First", true], ["After", true], ["Second", true]]);
});

test("an edit to a sheet goes to the row it was made to when an agent adds or removes rows at the same moment", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const title = "Rows on the move";
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "sheet", title, content: JSON.stringify({ columns: ["Name"], rows: [["a"], ["b"], ["c"], ["d"]] }) });
  const agent = (...ops: unknown[]) => mcp("update_artifact", { artifact_id: made.id, ops });
  const rows = async () => (JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content) as { rows: unknown[][] }).rows.map((r) => r[0]);
  /** What the agent does just before the next save arrives. */
  let before: (() => Promise<unknown>) | null = null;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && before) {
      const run = before;
      before = null;
      await run();
      await new Promise((r) => setTimeout(r, 600));
    }
    await route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: title });
  const cell = (row: number) => doc.locator(`[data-cell="${row}:0"]`);
  const type = async (row: number, text: string) => {
    await cell(row).click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };

  // Several edits, all made to the sheet on show; the cell stays the active one where its row went.
  before = () => agent({ op: "insert", at: 1, rows: [["x"], ["y"]] });
  await type(1, "B");
  await type(2, "C");
  await expect.poll(rows).toEqual(["x", "y", "a", "B", "C", "d"]);
  await expect(cell(3)).toHaveText("B");
  await expect(cell(5)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("alert")).toHaveCount(0);

  // While a cell is typed in, the sheet stays as it is on show.
  await cell(2).dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("A");
  await agent({ op: "remove_rows", rows: [1] });
  await expect(doc.getByTitle("Show or hide the history")).toContainText("Revision 5");
  await expect(cell(0)).toHaveText("x");
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await expect.poll(rows).toEqual(["y", "AA", "B", "C", "d"]);
  await expect(cell(0)).toHaveText("y");

  // Its row taken out, the edit is not made to another, and the sheet as it is now shows.
  before = () => agent({ op: "remove_rows", rows: [2] });
  await type(1, "Nowhere");
  await expect(page.getByRole("alert")).toContainText("it is not certain where your last change belongs now, so it was not saved.");
  await expect(doc.getByRole("row")).toHaveCount(5);
  expect(await rows()).toEqual(["y", "B", "C", "d"]);
  await type(1, "Bee");
  await expect.poll(rows).toEqual(["y", "Bee", "C", "d"]);
  await page.getByRole("button", { name: "Copy your version" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  // Again while the notice is up: the same words, how many times, and another version to copy.
  before = () => agent({ op: "remove_rows", rows: [2] });
  await type(1, "Nowhere");
  await expect(page.getByRole("alert")).toContainText("so it was not saved. This happened 2 times.");
  await expect(page.getByRole("button", { name: "Copy your version" })).toBeVisible();
  expect(await rows()).toEqual(["y", "C", "d"]);
  await agent({ op: "insert", at: 2, rows: [["Bee"]] });
  await expect(cell(1)).toHaveText("Bee");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // One blank row among others stays active when an agent appends far away, and takes what is typed.
  await agent({ op: "append", rows: [[null], [null], [null], [null]] });
  await expect(doc.getByRole("row")).toHaveCount(9);
  await cell(5).click();
  await agent({ op: "append", rows: [["far"]] });
  await expect(doc.getByRole("row")).toHaveCount(10);
  await page.keyboard.type("Mine");
  await page.keyboard.press("Enter");
  await expect.poll(rows).toEqual(["y", "Bee", "C", "d", null, "Mine", null, null, "far"]);

  // The active cell goes with its row through a sheet written whole in another order; without a certain one there is
  // none, and the next key goes nowhere.
  const whole = (columns: string[], rows: string[][]) => mcp("update_artifact", { artifact_id: made.id, content: JSON.stringify({ columns, rows }) });
  await cell(1).click();
  await whole(["Key", "Name"], [["4", "d"], ["3", "C"], ["2", "Bee"], ["1", "y"]]);
  await expect(doc.locator('[data-cell="2:1"]')).toHaveAttribute("aria-selected", "true");
  await whole(["Key", "Name"], [["5", "e"], ["6", "f"], ["7", "g"], ["8", "h"]]);
  await expect(cell(2)).toHaveText("7");
  await expect(doc.locator("td[aria-selected]")).toHaveCount(0);
  await page.keyboard.press("Delete");
  await page.keyboard.type("z?");
  await page.waitForTimeout(400);
  expect(await rows()).toEqual(["5", "6", "7", "8"]);
  await expect(doc.locator("td[aria-selected]")).toHaveCount(0);
  // The box shows that the sheet has the focus: its own ring would be cut off.
  await expect(doc.locator("div:has(> table:focus-visible)")).toHaveCSS("outline-style", "solid");
  // Nor to the app's shortcuts, also when the row it was on is no more.
  await expect(doc).toBeVisible();
  await cell(3).click();
  await agent({ op: "remove_rows", rows: [4] });
  await expect(doc.getByRole("row")).toHaveCount(4);
  await page.keyboard.type("?");
  await page.waitForTimeout(400);
  await expect(doc).toBeVisible();
  // Its row moved up from the end: the keys go with it.
  await cell(2).click();
  await agent({ op: "remove_rows", rows: [1] });
  await expect(doc.getByRole("row")).toHaveCount(3);
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await expect.poll(rows).toEqual(["6", "8"]);
});

test("a web page artifact runs in a frame that cannot reach slate, the network or the browser's storage", async ({ page }) => {
  // A page that tries everything and writes down what happened. Its own policy asks for more; a second policy can only narrow the first.
  const probe = `<!doctype html>
<html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline' data: blob:; connect-src *">
<style>body { font: 16px system-ui; margin: 24px; } h1 { color: #2453c9; }</style>
</head>
<body>
<h1>Launch dashboard</h1>
<pre id="out">not run</pre>
<script src="${base}/assets/outside.js"></script>
<script>
(async () => {
  const out = { ran: true };
  const attempt = async (name, fn) => {
    // An attempt that never answers got nowhere either.
    const silent = new Promise((_, reject) => setTimeout(reject, 1500));
    try { out[name] = "reached: " + String(await Promise.race([fn(), silent])).slice(0, 40); } catch (err) { out[name] = "blocked"; }
  };
  await attempt("fetch", () => fetch("${base}/api/overview").then((r) => r.status));
  await attempt("fetchNoCors", () => fetch("${base}/api/overview", { mode: "no-cors" }).then((r) => r.type));
  await attempt("post", () => fetch("${base}/api/workspaces", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status));
  await attempt("mcp", () => fetch("${base}/mcp", { method: "POST", body: "{}" }).then((r) => r.status));
  await attempt("image", () => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve("loaded"); i.onerror = reject; i.src = "${base}/api/health?" + Date.now(); }));
  await attempt("events", () => new Promise((resolve, reject) => { const s = new EventSource("${base}/api/events"); s.onopen = () => resolve("open"); s.onerror = reject; }));
  await attempt("parent", () => parent.document.title);
  await attempt("top", () => { top.location.href = "about:blank"; return "navigated"; });
  await attempt("storage", () => { localStorage.setItem("k", "v"); return "written"; });
  await attempt("cookie", () => { document.cookie = "k=v"; return document.cookie || Promise.reject(); });
  await attempt("popup", () => window.open("about:blank") ? "opened" : Promise.reject());
  out.outsideScript = typeof window.outside;
  document.getElementById("out").textContent = JSON.stringify(out);
})();
</script>
</body>
</html>`;
  // What the frame asks the browser for: each request must be refused before it is sent, and none answered.
  const refused: string[] = [];
  const answered: string[] = [];
  page.on("requestfailed", (request) => {
    if (request.frame() !== page.mainFrame()) refused.push(request.failure()?.errorText ?? "");
  });
  page.on("response", (response) => {
    if (response.request().frame() !== page.mainFrame()) answered.push(response.url());
  });
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Launch dashboard", content: probe });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Launch dashboard" });
  await expect(doc).toContainText("Web page");
  const frame = doc.locator("iframe");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  const inside = page.frameLocator('iframe[title="Launch dashboard"]');
  await expect(inside.getByRole("heading", { name: "Launch dashboard" })).toBeVisible();
  await expect(inside.locator("#out")).not.toHaveText("not run");
  expect(JSON.parse((await inside.locator("#out").textContent())!)).toEqual({
    ran: true,
    fetch: "blocked",
    fetchNoCors: "blocked",
    post: "blocked",
    mcp: "blocked",
    image: "blocked",
    events: "blocked",
    parent: "blocked",
    top: "blocked",
    storage: "blocked",
    cookie: "blocked",
    popup: "blocked",
    outsideScript: "undefined",
  });
  // Nothing left the frame: what it asked for was stopped by its policy. And slate's own page is where it was.
  expect(answered).toEqual([]);
  expect(refused.length).toBeGreaterThan(0);
  expect(new Set(refused)).toEqual(new Set(["csp"]));
  await expect(page).toHaveURL(/\/artifacts\/[A-Z]+-A\d+$/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "html-light.png") });

  // A rewrite replaces the page; its source is edited as text and compared like any other.
  await mcp("update_artifact", { artifact_id: made.id, edits: [{ old: "<h1>Launch dashboard</h1>", new: "<h1>Launch dashboard, week 2</h1>" }] });
  await expect(inside.getByRole("heading", { name: "Launch dashboard, week 2" })).toBeVisible();
  await doc.getByTitle("Show or hide the history").click();
  await doc.getByRole("radio", { name: "Changes" }).click();
  await expect(doc.getByRole("group", { name: "Changed lines" }).locator('[data-kind="add"]')).toContainText("week 2");
  await expect(doc.locator("iframe")).toHaveCount(0);
});

test("a canvas artifact is a drawing an agent starts and the user goes on with", async ({ page }) => {
  // Everything the canvas needs comes from slate: no font or script from anywhere else.
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(base) && !request.url().startsWith("data:") && !request.url().startsWith("blob:")) elsewhere.push(request.url());
  });
  const made = await mcp<{ id: string }>("create_artifact", {
    project_id: projectId,
    kind: "canvas",
    title: "Order flow",
    content: JSON.stringify({
      elements: [
        { id: "shop", type: "rectangle", x: 0, y: 0, width: 180, height: 70, backgroundColor: "#e6edfc", label: { text: "Shop" } },
        { id: "pay", type: "rectangle", x: 320, y: 0, width: 180, height: 70, label: { text: "Payment provider" } },
        { id: "ship", type: "diamond", x: 320, y: 180, width: 180, height: 110, label: { text: "Carrier" } },
        { type: "arrow", x: 180, y: 35, start: { id: "shop" }, end: { id: "pay" }, label: { text: "charge" } },
        { type: "arrow", x: 410, y: 70, start: { id: "pay" }, end: { id: "ship" }, label: { text: "paid" } },
        { type: "text", x: 0, y: -60, text: "Order flow", fontSize: 28 },
      ],
    }),
  });
  const stored = async () => {
    const artifact = await api<{ content: string; revision: number; author: string }>("GET", `/artifacts/${made.id}`);
    return { ...artifact, elements: (JSON.parse(artifact.content) as { elements: { type: string; version?: number }[] }).elements };
  };
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const doc = page.getByRole("article", { name: "Order flow" });
  await expect(doc).toContainText("Canvas");
  const board = doc.locator(".excalidraw");
  await expect(board.locator("canvas.interactive")).toBeVisible();
  await expect(board).not.toHaveClass(/excalidraw--view-mode/);
  await page.waitForTimeout(1500);
  // Looking at it writes nothing: the agent's short elements stay as written.
  expect(await stored()).toMatchObject({ revision: 1, author: "agent" });

  // The user draws a rectangle; a moment later it is saved, in Excalidraw's full form, as theirs.
  const box = (await board.locator("canvas.interactive").boundingBox())!;
  const draw = async (dx: number, dy: number) => {
    await board.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
    await page.mouse.move(box.x + dx, box.y + dy);
    await page.mouse.down();
    await page.mouse.move(box.x + dx + 120, box.y + dy + 60, { steps: 6 });
    await page.mouse.up();
  };
  // (Right of the panel of styles that opens with the tool.)
  await draw(360, box.height - 150);
  await expect.poll(async () => (await stored()).revision, { timeout: 8000 }).toBe(2);
  const once = await stored();
  expect(once.author).toBe("user");
  expect(once.elements.length).toBeGreaterThan(6);
  expect(once.elements.every((e) => typeof e.version === "number")).toBe(true);
  // A second stroke soon after is a step of the same revision.
  await draw(620, box.height - 150);
  await expect.poll(async () => (await stored()).revision, { timeout: 8000 }).toBe(3);
  expect((await api<{ revision: number }[]>("GET", `/artifacts/${made.id}/revisions`)).map((r) => r.revision)).toEqual([3, 1]);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "canvas-light.png") });

  // An agent rewrites the scene: the page takes it and does not save it back as the user's.
  await mcp("update_artifact", { artifact_id: made.id, content: JSON.stringify({ elements: [{ id: "only", type: "ellipse", x: 0, y: 0, width: 200, height: 120, label: { text: "Rewritten" } }] }) });
  await expect(doc).toContainText("Updated to revision 4");
  await page.waitForTimeout(1500);
  expect(await stored()).toMatchObject({ revision: 4, author: "agent" });

  // An earlier revision is looked at, not drawn on.
  await doc.getByTitle("Show or hide the history").click();
  await doc.getByRole("complementary", { name: "History" }).getByRole("listitem").last().getByRole("button").click();
  await expect(doc).toContainText("This is revision 1.");
  await expect(doc.locator(".excalidraw")).toHaveClass(/excalidraw--view-mode/);
  if (SHOTS) {
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, "canvas-history-dark.png") });
  }
  expect(elsewhere).toEqual([]);
});

test("a design is a board of frames: one opens on its own, steps through its iterations, branches, and downloads", async ({ page }) => {
  const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><circle cx="128" cy="128" r="100" fill="${fill}"/></svg>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", {
    project_id: projectId,
    kind: "design",
    title: "Ember marks",
    content: JSON.stringify({
      frames: [
        { name: "Seal", content: svg("#e8572a"), note: "A single glowing coal." },
        { name: "Mark", content: svg("#18202b") },
        { name: "Hero", content: "<!doctype html><body style='margin:0;font:48px system-ui'><h1>Ember</h1></body>", width: 1440, height: 900 },
      ],
    }),
  });
  // The current iteration of an SVG frame is drawn in the page, to be edited; an earlier one in a sandboxed frame.
  const fillOf = async (title: string) =>
    (await page.locator(`iframe[title="${title}"]`).count()) > 0
      ? page.frameLocator(`iframe[title="${title}"]`).first().locator("circle").getAttribute("fill")
      : page.getByTestId("svg-drawing").locator("circle").getAttribute("fill");
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const cards = page.locator("[data-frame]");
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText("A single glowing coal.");

  // An agent adds a variant: it sits after its parent, live.
  await mcp("update_artifact", { artifact_id: made.key, ops: [{ op: "add_frame", name: "Seal, bean", parent: "seal", content: svg("#7a3b1d") }] });
  await expect(cards).toHaveCount(4);
  await expect(cards).toHaveCount(4);
  expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-frame")))).toEqual(["seal", "seal-bean", "mark", "hero"]);
  // A new round goes in a section of its own, titled, with a line on it; the board gets a note.
  await mcp("update_artifact", { artifact_id: made.key, ops: [{ op: "describe_board", note: "Ember, logo proposals" }, { op: "update_frame", frame: "hero", section: "Round 2" }, { op: "set_section", name: "Round 2", note: "The page, with the seal." }] });
  const round2 = page.getByRole("region", { name: "Round 2" });
  await expect(round2.getByRole("heading", { name: "Round 2" })).toBeVisible();
  await expect(round2).toContainText("The page, with the seal.");
  await expect(round2.locator("[data-frame]")).toHaveCount(1);
  await expect(page.getByText("Ember, logo proposals")).toBeVisible();
  // Frames of a section are drawn at one height.
  const heights = await page.getByRole("region", { name: "Frames" }).locator("[data-frame] button[aria-label$='open on its own']").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "design-board.png") });

  // Zoom in on Seal: the address says so, and so does get_focus.
  await cards.filter({ hasText: /^Seal/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}/seal$`));
  await expect.poll(async () => (await mcp<{ focus: { frame: { id: string } } | null }>("get_focus", {})).focus?.frame.id).toBe("seal");
  const bar = page.getByRole("group", { name: "Iterations" });
  await expect(bar).toContainText("Iteration 1 of 1 · current");
  await expect(page.getByText("Variants:")).toContainText("Seal, bean");

  // "Make it green": the agent changes that frame; the new iteration shows; ← steps back to the first.
  await mcp("update_artifact", { artifact_id: made.key, ops: [{ op: "update_frame", frame: "seal", content: svg("#2f9e44"), change: "Greener" }] });
  await expect(bar).toContainText("Iteration 2 of 2 · current");
  await expect.poll(() => fillOf("Seal")).toBe("#2f9e44");
  expect((await api<{ revision: number; note: string | null }[]>("GET", `/artifacts/${made.id}/revisions`))[0]!.note).toBe("Updated frame seal: Greener");
  await page.keyboard.press("ArrowLeft");
  await expect(bar).toContainText("Iteration 1 of 2");
  await expect.poll(() => fillOf("Seal")).toBe("#e8572a");
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.locator('iframe[title="Seal, current"]')).toHaveCount(1);
  if (SHOTS) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, "design-compare.png") });
  }
  // Keep the first: it is current again, and the green one is kept as the earlier iteration in its place.
  await page.getByRole("button", { name: "Keep this one" }).click();
  await expect(bar).toContainText("Iteration 2 of 2 · current");
  await expect.poll(() => fillOf("Seal")).toBe("#e8572a");

  // Choose it, and download it.
  await page.getByRole("button", { name: "Choose" }).click();
  await expect(page.getByRole("button", { name: "Chosen" })).toBeVisible();
  const svgFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "SVG", exact: true }).click();
  expect((await svgFile).suggestedFilename()).toBe("seal.svg");
  const pngFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "PNG", exact: true }).click();
  const png = await pngFile;
  expect(png.suggestedFilename()).toBe("seal.png");
  const head = (await import("node:fs")).readFileSync((await png.path())!).subarray(0, 8);
  expect([...head]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // Branch from an earlier iteration: the new variant opens.
  await page.keyboard.press("ArrowLeft");
  await expect(bar).toContainText("Iteration 1 of 2");
  await page.getByRole("button", { name: "Branch" }).click();
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}/seal-variant$`));
  await expect.poll(() => fillOf("Seal variant")).toBe("#2f9e44");
  await expect(page.getByText("Variant of")).toContainText("Seal");

  // Esc zooms out to the board, where the chosen one is marked; Esc again leaves the design.
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}$`));
  await expect(page.locator('[data-frame="seal"]')).toHaveAttribute("data-chosen", "true");
  await expect(page.locator('[data-frame="seal-variant"]')).toBeVisible();
  await expect.poll(async () => (await mcp<{ focus: unknown }>("get_focus", {})).focus).toBeNull();
  // An HTML frame downloads as a page, opens in a tab of its own (sandboxed there too), and copies as code.
  await cards.filter({ hasText: "Hero" }).click();
  await expect(page.getByRole("button", { name: "Download page" })).toBeVisible();
  const open = page.getByRole("link", { name: "Open" });
  await expect(open).toHaveAttribute("href", new RegExp(`^/pages/${made.key}/hero$`));
  const [tab] = await Promise.all([page.context().waitForEvent("page"), open.click()]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe(`${base}/pages/${made.key}/hero`);
  await tab.close();
  const served = await fetch(`${base}/pages/${made.key}/hero`);
  expect(served.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/artifacts$/);
});

test("an SVG frame's shapes are selected, recoloured, moved, resized and removed in place, and the agent sees the selection", async ({ page }) => {
  const drop = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" onload="window.parent.__pwned='onload'">
    <script>window.parent.__pwned = 'script'</script>
    <rect width="512" height="512" fill="#FBF7F2"/>
    <g id="mark"><path id="drop" d="M256 80 C300 80 380 220 380 300 A124 124 0 0 1 132 300 C132 220 212 80 256 80 Z" fill="#2A1D17"/>
    <circle id="coal" cx="256" cy="310" r="50" fill="#E8572A" onclick="window.__pwned='click'"/></g>
    <foreignObject width="10" height="10"><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="window.__pwned='img'"/></foreignObject>
  </svg>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Drop", content: JSON.stringify({ frames: [{ name: "Drop", content: drop }] }) });
  const read = async () => {
    const a = await api<{ content: string }>("GET", `/artifacts/${made.id}`);
    return JSON.parse(a.content).frames[0] as { content: string; iterations: unknown[] };
  };
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  await page.locator('[data-frame="drop"]').click();
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}/drop$`));
  const layers = page.getByRole("complementary", { name: "Layers" });
  // Front first, as design tools list them.
  const names = layers.locator("[data-layer] > button:not([aria-pressed])");
  await expect(names).toHaveText(["g mark", "circle coal", "path drop", "rect rect"]);
  const coal = page.getByTestId("svg-drawing").locator("circle#coal");

  // A first click picks the group, a second goes into it.
  await coal.click();
  await expect(layers.getByRole("button", { name: "g mark" })).toHaveAttribute("aria-current", "true");
  await coal.click();
  await expect(layers.getByRole("button", { name: "circle coal" })).toHaveAttribute("aria-current", "true");
  await expect.poll(async () => (await mcp<{ focus: { selection: { name: string; markup: string } | null } }>("get_focus", {})).focus?.selection?.name).toBe("coal");
  // Nothing of the agent's markup ran in slate's page.
  expect(await page.evaluate(() => (window as unknown as { __pwned?: string }).__pwned)).toBeUndefined();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "svg-edit-selected.png") });

  // Recolour: shown at once, saved as the frame's next iteration with a note.
  const props = page.getByRole("region", { name: "Properties" });
  await props.getByLabel("Fill").fill("#2f9e44");
  await expect.poll(async () => (await read()).content).toContain('fill="#2f9e44"');
  expect((await read()).iterations).toHaveLength(1);
  expect((await api<{ note: string | null }[]>("GET", `/artifacts/${made.id}/revisions`))[0]!.note).toBe("Updated frame drop: Changed the fill of coal");
  await expect(page.getByText("Iteration 2: Changed the fill of coal")).toBeVisible();

  // ⌘Z / Ctrl+Z undoes it, ⇧⌘Z redoes it, each written back as an iteration.
  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await coal.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read()).content).toContain('fill="#E8572A"');
  await expect(page.getByText("Iteration 3: Undid: Changed the fill of coal")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await read()).content).toContain('fill="#2f9e44"');
  await expect(page.getByRole("button", { name: "Redo" })).toBeDisabled();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await read()).content).toContain('fill="#E8572A"');
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(async () => (await read()).content).toContain('fill="#2f9e44"');

  // Drag it, nudge it with the arrow keys, enlarge it (once the drawing has been redrawn).
  let measured: Awaited<ReturnType<typeof coal.boundingBox>> = null;
  await expect.poll(async () => (measured = await coal.boundingBox()) !== null).toBe(true);
  const box = measured!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => /<circle[^>]*id="coal"[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\)"/.exec((await read()).content)?.slice(1).map(Number)).toEqual([expect.any(Number), expect.any(Number)]);
  const [x1] = /<circle[^>]*transform="translate\(([-\d.]+) ([-\d.]+)\)"/.exec((await read()).content)!.slice(1).map(Number);
  expect(x1).toBeGreaterThan(10);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => Number(/<circle[^>]*transform="translate\(([-\d.]+)/.exec((await read()).content)![1])).toBeGreaterThan(x1!);
  await expect(page.getByRole("group", { name: "Iterations" })).toContainText("· current");
  await props.getByRole("button", { name: "Enlarge" }).click();
  await expect.poll(async () => (await read()).content).toMatch(/<circle[^>]*transform="[^"]*scale\(1\.1\)/);

  // Arrange: behind the drop by button, back in front by ⌘], then to the back by drag in the list.
  const order = async () => [...(await read()).content.matchAll(/<(path|circle)[^>]*id="(\w+)"/g)].map((m) => m[2]).join(" ");
  await props.getByRole("button", { name: "Send to back" }).click();
  await expect.poll(order).toBe("coal drop");
  await expect(names).toHaveText(["g mark", "path drop", "circle coal", "rect rect"]);
  await expect(layers.locator('[data-layer] > button[aria-current="true"]')).toHaveText("circle coal");
  await page.keyboard.press("ControlOrMeta+BracketRight");
  await expect.poll(order).toBe("drop coal");
  await expect(names).toHaveText(["g mark", "circle coal", "path drop", "rect rect"]);
  const row = (name: string) => layers.locator("[data-layer]", { hasText: name });
  const below = (await row("path drop").boundingBox())!;
  await row("circle coal").dragTo(row("path drop"), { sourcePosition: { x: 7, y: 10 }, targetPosition: { x: 20, y: below.height - 3 } });
  await expect.poll(order).toBe("coal drop");
  await expect(page.getByText(/Moved coal behind drop/)).toBeVisible();

  // Rename by double-click, hide and show by the eye.
  await row("circle coal").locator("> button:not([aria-pressed])").dblclick();
  await layers.getByLabel("Layer name").fill("Glow");
  await layers.getByLabel("Layer name").press("Enter");
  await expect.poll(async () => (await read()).content).toContain('data-name="Glow"');
  await expect(names).toHaveText(["g mark", "path drop", "circle Glow", "rect rect"]);
  await layers.getByRole("button", { name: "Hide drop" }).click();
  await expect.poll(async () => (await read()).content).toMatch(/<path[^>]*display="none"/);
  await expect(page.getByTestId("svg-drawing").locator("path#drop")).toBeHidden();
  const kept = (await read()).iterations.length;
  await layers.getByRole("button", { name: "Show drop" }).click();
  await expect.poll(async () => (await read()).content).not.toContain('display="none"');
  // Hiding and showing are view changes: no iteration, and the two are one revision.
  expect((await read()).iterations).toHaveLength(kept);
  const notes = (await api<{ note: string | null }[]>("GET", `/artifacts/${made.id}/revisions`)).map((r) => r.note);
  expect(notes[0]).toBe("Changed what shows in frame drop");
  expect(notes[1]).not.toBe("Changed what shows in frame drop");
  // Let go of the shape: the agent still learns which one was last selected.
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await mcp<{ focus: { selection: unknown; last_selection: { name: string } | null } }>("get_focus", {})).focus?.last_selection?.name).toBe("Glow");
  await row("circle Glow").locator("> button:not([aria-pressed])").click();

  // Remove it; Esc lets go, then leaves for the board.
  // The selection followed the shape through every move.
  await expect(row("circle Glow").locator("> button:not([aria-pressed])")).toHaveAttribute("aria-current", "true");
  await page.locator("body").press("Delete");
  await expect.poll(async () => (await read()).content).not.toContain('id="coal"');
  await expect(names).toHaveText(["g mark", "path drop", "rect rect"]);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "svg-layers.png") });
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`/artifacts/${made.key}$`));
  // Every edit is an iteration, so the first drop is still a ← away.
  expect((await read()).iterations.length).toBeGreaterThanOrEqual(5);
});

test("a design's history draws what a revision changed, frame by frame, before and after", async ({ page }) => {
  const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="${fill}"/></svg>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", {
    project_id: projectId,
    kind: "design",
    title: "Marks",
    content: JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }, { name: "Mark", content: svg("blue") }, { name: "Old", content: svg("gray") }] }),
  });
  await mcp("update_artifact", {
    artifact_id: made.key,
    ops: [
      { op: "update_frame", frame: "seal", content: svg("green"), change: "Greener" },
      { op: "choose_frame", frame: "mark" },
      { op: "remove_frame", frame: "old" },
      { op: "add_frame", name: "New", content: svg("gold"), section: "Round 2" },
    ],
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  await page.getByTitle("Show or hide the history").click();
  await page.getByRole("radio", { name: "Changes" }).click();
  await expect(page.getByText("4 frames changed, against revision 1.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Board changes" })).toContainText("Section “Round 2” added");
  const seal = page.getByRole("region", { name: "Seal: redrawn" });
  await expect(seal).toContainText("Greener");
  await expect(seal.locator("iframe")).toHaveCount(2);
  expect(await seal.locator("iframe").evaluateAll((els) => els.map((e) => (e as HTMLIFrameElement).srcdoc.match(/fill="(\w+)"/)?.[1]))).toEqual(["red", "green"]);
  await expect(page.getByRole("region", { name: "Mark: changed" })).toContainText("Chosen");
  await expect(page.getByRole("region", { name: "Old: removed" }).locator("iframe")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "New: added" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "design-changes.png") });
  // The text diff is a click away, and back.
  await page.getByRole("button", { name: "Show the text diff" }).click();
  await expect(page.getByRole("group", { name: "Changed lines" })).toBeVisible();
  await page.getByRole("button", { name: "Show the frames" }).click();
  await expect(seal).toBeVisible();
});

test("a frame open on its own stays open in an earlier revision, beside the frame as it is now", async ({ page }) => {
  const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="${fill}"/></svg>`;
  const made = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Seals", content: JSON.stringify({ frames: [{ name: "Seal", content: svg("red") }, { name: "Mark", content: svg("blue") }] }) });
  await mcp("update_artifact", { artifact_id: made.key, ops: [{ op: "update_frame", frame: "seal", content: svg("green"), change: "Greener" }] });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const doc = page.getByRole("article", { name: "Seals" });
  await doc.getByRole("button", { name: "Open Seal", exact: true }).click();
  await expect(doc.getByRole("heading", { name: "Seal", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/seal$/);
  await doc.getByRole("button", { name: "Revision 2" }).click();
  await expect(page).toHaveURL(/\/seal$/);
  await doc.getByRole("complementary", { name: "History" }).getByRole("listitem").nth(1).click();
  await expect(page).toHaveURL(/\/seal$/);
  // Still Seal, not the board: revision 1's beside today's.
  await expect(doc.getByRole("heading", { name: "Seal", exact: true })).toBeVisible();
  await expect(doc.getByText("Now, revision 2")).toBeVisible();
  await expect(doc.locator("[data-compare] figcaption")).toHaveText(["Now, revision 2", "Revision 1"]);
  const stage = doc.locator("[data-compare] iframe");
  await expect(stage).toHaveCount(2);
  expect(await stage.evaluateAll((els) => els.map((e) => (e as HTMLIFrameElement).srcdoc.match(/fill="(\w+)"/)?.[1]))).toEqual(["green", "red"]);
});

test("a design downloads as one page of its frames, to open without slate", async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>';
  const made = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Kit marks", content: JSON.stringify({ frames: [{ name: "Seal", content: svg }] }) });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const doc = page.getByRole("article", { name: "Kit marks" });
  const [download] = await Promise.all([page.waitForEvent("download"), doc.getByRole("button", { name: "More actions" }).click().then(() => doc.getByRole("menuitem", { name: "Board page" }).click())]);
  expect(download.suggestedFilename()).toBe("kit-marks.html");
  // Opened as a file, it shows the frame.
  const file = path.join(test.info().outputDir, "kit-marks.html");
  await download.saveAs(file);
  const opened = await page.context().newPage();
  await opened.goto(`file://${file}`);
  await expect(opened.getByRole("heading", { name: "Kit marks" })).toBeVisible();
  await expect(opened.frameLocator('iframe[title="Seal"]').locator("rect")).toHaveAttribute("fill", "red");
  await opened.close();
});

test("a design downloads as a kit: all its frames, or the chosen ones, as SVG and PNG", async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>';
  const made = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Kit pack", content: JSON.stringify({ frames: [{ name: "Seal", content: svg, chosen: true }, { name: "Other", content: svg }] }) });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const doc = page.getByRole("article", { name: "Kit pack" });
  const names = async (item: string, file: string) => {
    await doc.getByRole("button", { name: "Kit" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), doc.getByRole("menuitem", { name: item }).click()]);
    expect(download.suggestedFilename()).toBe("kit-pack-kit.zip");
    const saved = path.join(test.info().outputDir, file);
    await download.saveAs(saved);
    return execFileSync("unzip", ["-Z1", saved]).toString().trim().split("\n").sort();
  };
  expect(await names("All frames 2 frames", "all.zip")).toEqual(["index.html", "other.png", "other.svg", "other@2x.png", "seal.png", "seal.svg", "seal@2x.png"]);
  expect(await names("Chosen frames 1 frame", "chosen.zip")).toEqual(["index.html", "seal.png", "seal.svg", "seal@2x.png"]);
});

test("an artifact moves from the personal space into a project, onto one of its items", async ({ page }) => {
  const item = await mcp<{ id: string; key: string }>("add_item", { project_id: projectId, title: "Brand kit" });
  const made = await mcp<{ id: string; key: string; project_id: string }>("create_artifact", { personal: true, title: "Kit notes", content: "# Kit" });
  await page.goto(`${base}/?project=${made.project_id}&view=artifacts&artifact=${made.key}`);
  const doc = page.getByRole("article", { name: "Kit notes" });
  await doc.getByRole("button", { name: "More actions" }).click();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifact-menu.png"), clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: 360 } });
  await doc.getByRole("menuitem", { name: "Move…" }).click();
  const dialog = page.getByRole("dialog", { name: "Move the artifact" });
  const key = (await api<{ key: string }>("GET", `/projects/${projectId}`)).key;
  await dialog.getByLabel("Project").selectOption(projectId);
  await expect(dialog.getByText("takes that project's next key; the old one still opens it")).toBeVisible();
  await dialog.getByLabel("Item").selectOption({ label: `${item.key} Brand kit` });
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifact-move.png") });
  await dialog.getByRole("button", { name: "Move" }).click();
  // Now in the project, under its key, on the item.
  const moved = page.getByRole("article", { name: "Kit notes" });
  await expect(page).toHaveURL(new RegExp(`/${key}/artifacts/${key}-A\\d+$`));
  await expect(moved.getByRole("button", { name: item.key, exact: true })).toHaveAttribute("title", `Attached to: ${item.key} Brand kit`);
  const listed = await api<{ key: string; item: { key: string } | null }[]>("GET", `/projects/${projectId}/artifacts`);
  expect(listed.find((a) => a.key.startsWith(`${key}-A`) && a.item?.key === item.key)).toBeTruthy();
  const newUrl = page.url();
  // A link with its old key opens it where it is now.
  await page.goto(`${base}/?project=${made.project_id}&view=artifacts&artifact=${made.key}`);
  await expect(page).toHaveURL(newUrl);
  await expect(page.getByRole("article", { name: "Kit notes" })).toBeVisible();
});

test("a card links to artifacts: by an artifact ref from any card, by its key in the text, and the artifact lists them back", async ({ page }) => {
  const key = (await api<{ key: string }>("GET", `/projects/${projectId}`)).key;
  const design = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, item_id: itemId, title: "Shop design", content: "# Shop design" });
  // An agent files a card pointing to it, and names it, and another card, in the text.
  const copy = await mcp<{ key: string; refs: { type: string; artifact: { key: string; title: string } }[] }>("add_item", {
    project_id: projectId,
    title: "Write the shop copy",
    details: `Follow ${design.key}; it comes from ${itemKey}. UTF-8 stays text.`,
    refs: [{ type: "artifact", target: design.key }],
  });
  expect(copy.refs[0]).toMatchObject({ type: "artifact", artifact: { key: design.key, title: "Shop design" } });

  await page.goto(`${base}/${key}/board?item=${copy.key}`);
  const drawer = page.getByRole("complementary", { name: "Item" });
  const artifacts = drawer.getByRole("region", { name: "Artifacts" });
  await expect(artifacts.getByRole("button", { name: /Shop design/ })).toBeVisible();
  // Not also listed with the file and commit refs.
  await expect(drawer.getByText("Refs", { exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("link", { name: "UTF-8" })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifact-linked-card.png") });

  // The key in the text opens the artifact, which lists the cards that link to it besides its own item.
  await drawer.getByRole("link", { name: design.key }).click();
  await expect(page).toHaveURL(new RegExp(`/${key}/artifacts/${design.key}$`));
  const doc = page.getByRole("article", { name: "Shop design" });
  // Its cards: the one it is attached to, then the one that links to it.
  await expect(doc.getByRole("button", { name: itemKey, exact: true })).toHaveAttribute("title", /^Attached to/);
  await expect(doc.getByRole("button", { name: copy.key, exact: true })).toHaveAttribute("title", `Links to it: ${copy.key} Write the shop copy`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifact-cards.png"), clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: 120 } });
  await doc.getByRole("button", { name: copy.key, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`item=${copy.key}`));
  await expect(drawer.getByText("Write the shop copy").first()).toBeVisible();
  // An item key in the text opens that item.
  await drawer.getByRole("link", { name: itemKey }).click();
  await expect(page).toHaveURL(new RegExp(`item=${itemKey}`));

  // The user links it from a third card by its short key, and unlinks it.
  const third = await api<{ id: string; key: string }>("POST", "/items", { projectId, title: "Pick the photos" });
  await page.goto(`${base}/${key}/board?item=${third.key}`);
  await drawer.getByRole("button", { name: "Artifact", exact: true }).click();
  await drawer.getByLabel("Target").fill(design.key.slice(design.key.indexOf("-") + 1));
  await drawer.getByRole("button", { name: "Add", exact: true }).click();
  await expect(artifacts.getByRole("button", { name: /Shop design/ })).toBeVisible();
  await artifacts.getByRole("button", { name: `Unlink ${design.key}` }).click();
  await expect(drawer.getByRole("region", { name: "Artifacts" })).toHaveCount(0);

  // A ref that came in a board file, to an artifact only another machine has.
  const board = await fetch(`${base}/api/projects/${projectId}/export.md`).then((r) => r.text());
  const anchor = `<!-- slate id:${third.id} rev:1 -->`;
  expect(board).toContain(anchor);
  await api("POST", `/projects/${projectId}/import`, { markdown: board.replace(anchor, `${anchor}\n  - artifact \`mYry3tCSDv\` — the shot list`) });
  await expect(artifacts).toContainText("the shot listnot on this machine");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifact-missing.png") });
  await artifacts.getByRole("button", { name: "Unlink the missing artifact" }).click();
  await expect(drawer.getByRole("region", { name: "Artifacts" })).toHaveCount(0);
});

test("an HTML frame opens as a working page; Edit picks its elements and changes them in place: words, colours, order", async ({ page }) => {
  const html = `<main style="font-family:system-ui;padding:24px"><h1 id="headline">Top stories</h1><p class="lede">Three for today</p><button onclick="this.textContent='Clicked'">Read story</button><h2 class="mixed">Lift heavier.<br><span style="color:#ff5a1f">Any hour.</span></h2></main>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", {
    project_id: projectId,
    kind: "design",
    title: "Prototype",
    content: JSON.stringify({ frames: [{ name: "Stack", kind: "html", content: html, width: 640, height: 400 }] }),
  });
  const read = async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0] as { content: string; iterations: unknown[] };
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  await page.locator('[data-frame="stack"]').click();
  const frame = page.frameLocator('[data-testid="html-page"]');
  const panel = page.getByRole("complementary", { name: "Properties panel" });
  // It opens as a working page, full width: a click reaches it, and no panel.
  await frame.locator("button").click();
  await expect(frame.locator("button")).toHaveText("Clicked");
  await expect(panel).toBeHidden();
  // The page at a phone's width and a tablet's, then its own again: the page stays as it was (no reload).
  const sizes = page.getByRole("group", { name: "Screen size" });
  const shown = page.getByTestId("html-page");
  await sizes.getByRole("button", { name: "Phone" }).click();
  await expect(sizes.getByRole("button", { name: "Phone" })).toHaveAttribute("aria-pressed", "true");
  await expect(shown).toHaveCSS("width", "390px");
  await expect(frame.locator("button")).toHaveText("Clicked");
  await sizes.getByRole("button", { name: "Tablet" }).click();
  await expect(shown).toHaveCSS("width", "820px");
  await sizes.getByRole("button", { name: "Desktop" }).click();
  await expect(shown).toHaveCSS("width", "1280px");
  // Edit shows the panel and makes clicks pick elements.
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  await expect(panel.getByText("double-click any text")).toBeVisible();

  // A click on the page selects the element under it, and agents see it.
  await frame.locator("p.lede").click();
  const props = page.getByRole("region", { name: "Properties" });
  await expect(props.getByRole("heading", { name: "p.lede “Three for today”" })).toBeVisible();
  await expect.poll(async () => (await api<{ focus: { selection: { path: string; kind: string } | null } | null }>("GET", "/focus")).focus?.selection).toMatchObject({ path: "/0/1", kind: "p" });
  // Its colour, from the page, then set here.
  await props.getByLabel("Text colour").fill("#c0392b");
  await expect.poll(async () => (await read()).content).toContain('<p class="lede" style="color: rgb(192, 57, 43);">');
  await expect(frame.locator("p.lede")).toHaveCSS("color", "rgb(192, 57, 43)");
  await props.getByLabel("Padding").fill("4px 8px");
  await expect.poll(async () => (await read()).content).toContain("padding: 4px 8px");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "html-frame-edit.png") });

  // A double-click edits the words in place; Enter saves them as an iteration.
  await frame.locator("h1").dblclick();
  await page.keyboard.type("Today's news");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await read()).content).toContain(`<h1 id="headline">Today's news</h1>`);
  await expect(page.getByText(/Changed the text of headline to “Today's news”/)).toBeVisible();

  // A line with a break and a coloured word in it is edited whole, in place; its tags stay.
  await frame.locator("h2.mixed span").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Train harder.");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await read()).content).toContain('<h2 class="mixed">Train harder.</h2>');
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read()).content).toContain('<h2 class="mixed">Lift heavier.<br><span style="color:#ff5a1f">Any hour.</span></h2>');
  await expect(frame.locator("h2.mixed span")).toHaveText("Any hour.");
  await frame.locator("h2.mixed span").dblclick();
  // Only the selected words go: the end of "Any hour." is replaced, the break and the span stay.
  await frame.locator("h2.mixed span").evaluate((span) => {
    const range = document.createRange();
    range.setStart(span.firstChild!, 4);
    range.setEnd(span.firstChild!, 9);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.keyboard.type("time.");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await read()).content).toContain('<h2 class="mixed">Lift heavier.<br><span style="color:#ff5a1f">Any time.</span></h2>');

  // Order: the button moves up, above the lede; Delete removes the selection; ⌘Z brings it back.
  await frame.locator("button").click();
  await props.getByRole("button", { name: "Move up" }).click();
  await expect.poll(async () => (await read()).content).toMatch(/<\/h1><button[^>]*>Read story<\/button><p/);
  await expect(frame.locator("main > :nth-child(2)")).toHaveText("Read story");
  await frame.locator("p.lede").click();
  await expect(props.getByRole("heading", { name: "p.lede “Three for today”" })).toBeVisible();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await read()).content).not.toContain("lede");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read()).content).toContain("lede");

  // Selecting, clicks do not reach the page; trying it, they do.
  await frame.locator("button").click();
  await expect(frame.locator("button")).toHaveText("Read story");
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Preview" }).click();
  await expect(panel).toBeHidden();
  await frame.locator("button").click();
  await expect(frame.locator("button")).toHaveText("Clicked");
  expect((await read()).content).toContain(">Read story</button>");
});

test("a page's font may be a Google Font when its project allows the CDNs: picking one adds it to the page", async ({ page }) => {
  const made = await mcp<{ id: string; key: string }>("create_artifact", {
    project_id: projectId,
    kind: "design",
    title: "Fonts page",
    content: JSON.stringify({ frames: [{ name: "Page", kind: "html", content: `<h1 class="title">Ridge</h1>`, width: 640, height: 400 }] }),
  });
  const read = async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0].content as string;
  const open = async () => {
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
    await page.locator('[data-frame="page"]').click();
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    await page.frameLocator('[data-testid="html-page"]').locator("h1").click();
  };
  // Off: the field says why there are none.
  await open();
  const props = page.getByRole("region", { name: "Properties" });
  await expect(page.getByText("Google Fonts are off for this project")).toBeVisible();
  // On: picking one sets it and links its stylesheet in the page.
  await mcp("update_project", { project_id: projectId, artifact_cdns: true });
  try {
    await open();
    await expect(page.getByText("Google Fonts are off for this project")).toBeHidden();
    await expect(page.locator('#slate-html-fonts option[value="\'Bebas Neue\', Impact, sans-serif"]')).toHaveCount(1);
    await props.getByLabel("Font", { exact: true }).fill("'Bebas Neue', Impact, sans-serif");
    await expect.poll(read).toContain('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bebas+Neue&amp;display=swap">');
    expect(await read()).toContain(`style="font-family: &quot;Bebas Neue&quot;, Impact, sans-serif;"`);
    await expect(page.getByText(/Set the font of h1.title “Ridge” to Bebas Neue/)).toBeVisible();
  } finally {
    await mcp("update_project", { project_id: projectId, artifact_cdns: false });
  }
});

test("a text in an SVG frame is edited in place: its words by double-click, its font in Properties", async ({ page }) => {
  const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" font-family="Georgia, serif"><rect width="480" height="360" fill="#F5EBDD"/><text data-name="Wordmark" x="240" y="200" text-anchor="middle" font-size="48">LEVAIN</text><text data-name="Tagline" x="240" y="250" text-anchor="middle" font-size="14"><tspan>baked at dawn</tspan></text></svg>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Type", content: JSON.stringify({ frames: [{ name: "Logo", content: logo }] }) });
  const read = async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0] as { content: string; iterations: unknown[] };
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  await page.locator('[data-frame="logo"]').click();
  const word = page.getByTestId("svg-drawing").locator("text").first();
  await expect(word).toBeVisible();

  // Double-click the wordmark: a field over it takes its words; Enter saves them as an iteration.
  await word.dblclick();
  const field = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(field).toHaveValue("LEVAIN");
  await field.fill("Levain & Co");
  await field.press("Enter");
  await expect.poll(async () => (await read()).content).toContain(">Levain &amp; Co</text>");
  await expect(page.getByText(/Changed the text of Wordmark to “Levain & Co”/)).toBeVisible();
  // Esc leaves the words as they were.
  await word.dblclick();
  await field.fill("nope");
  await field.press("Escape");
  await expect(field).toBeHidden();
  expect((await read()).content).not.toContain("nope");

  // Properties: font (inherited shown), size, spacing, weight; a tspan's words too.
  const props = page.getByRole("region", { name: "Properties" });
  await expect(props.getByLabel("Font", { exact: true })).toHaveAttribute("placeholder", "Georgia, serif");
  await props.getByLabel("Font size").fill("56");
  await expect.poll(async () => (await read()).content).toContain('font-size="56"');
  await props.getByLabel("Letter spacing").fill("6");
  await expect.poll(async () => (await read()).content).toContain('letter-spacing="6"');
  await props.getByLabel("Font weight").selectOption("700");
  await expect.poll(async () => (await read()).content).toContain('font-weight="700"');
  await props.getByLabel("Font", { exact: true }).fill("Helvetica, Arial, sans-serif");
  await props.getByLabel("Font", { exact: true }).press("Enter");
  await expect.poll(async () => (await read()).content).toMatch(/<text[^>]*font-family="Helvetica, Arial, sans-serif"[^>]*>Levain/);

  await page.getByRole("complementary", { name: "Layers" }).getByRole("button", { name: "text Tagline" }).click();
  await props.getByLabel("Words").fill("since 1990");
  await props.getByLabel("Words").press("Enter");
  await expect.poll(async () => (await read()).content).toContain("<tspan>since 1990</tspan>");
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "svg-text.png") });
  // Each change is an iteration; ⌘Z undoes the last.
  expect((await read()).iterations.length).toBeGreaterThanOrEqual(5);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await read()).content).toContain("<tspan>baked at dawn</tspan>");
});

test("a project may let its pages and designs load from public CDNs; off, they load nothing", async ({ page }) => {
  const made = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Chart", content: '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1"></script><p>chart</p>' });
  const policy = async () => (await page.locator(`iframe[title="Chart"]`).getAttribute("srcdoc"))!.match(/content="([^"]*)"/)![1]!;
  await page.goto(`${base}/?project=${projectId}&view=artifacts`);
  const box = page.getByRole("checkbox", { name: /load libraries and fonts from public CDNs/ });
  await expect(box).not.toBeChecked();
  await page.getByRole("button", { name: /Chart/ }).click();
  expect(await policy()).not.toContain("jsdelivr");

  // Turned on from the list, the page's policy names the CDNs; the agent sees the setting.
  await page.keyboard.press("Escape");
  await box.click();
  await expect(box).toBeChecked();
  await expect.poll(async () => (await mcp<{ artifact_cdns: boolean; id: string }[]>("list_projects", {})).find((p) => p.id === projectId)?.artifact_cdns).toBe(true);
  await page.getByRole("button", { name: /Chart/ }).click();
  await expect.poll(policy).toContain("https://cdn.jsdelivr.net");
  expect(await policy()).toContain("connect-src 'none'");
  // And off again, by an agent.
  await mcp("update_project", { project_id: projectId, artifact_cdns: false });
  await expect.poll(policy).not.toContain("jsdelivr");
  void made;
});

test("a web page works like a page frame: screen sizes, a tab of its own, and its text edited in place as revisions", async ({ page }) => {
  const html = `<style>.cols{display:flex}@media (max-width:600px){.cols{display:block}}</style><h1>Welcome <em>in</em></h1><div class="cols"><p>One</p><p>Two</p></div>`;
  const made = await mcp<{ id: string; key: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Welcome page", content: html });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const shown = page.getByTestId("html-page");
  const frame = page.frameLocator('[data-testid="html-page"]');
  await expect(frame.locator("h1")).toHaveText("Welcome in");
  // A phone's width: its own media queries apply; pressed again, it fills the space again.
  const sizes = page.getByRole("group", { name: "Screen size" });
  await sizes.getByRole("button", { name: "Phone" }).click();
  await expect(shown).toHaveCSS("width", "390px");
  await expect(frame.locator(".cols")).toHaveCSS("display", "block");
  await sizes.getByRole("button", { name: "Phone" }).click();
  await expect(frame.locator(".cols")).toHaveCSS("display", "flex");
  // Open in a tab: served on its own, sandboxed.
  const doc = page.getByRole("article", { name: "Welcome page" });
  await expect(doc.getByRole("link", { name: "Open in a tab" })).toHaveAttribute("href", `/pages/${made.key}`);
  const served = await fetch(`${base}/pages/${made.key}`);
  expect(served.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
  expect(await served.text()).toContain("<h1>Welcome <em>in</em></h1>");
  // Edit: a double-click edits the line whole, and it is saved as the user's revision.
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  await frame.locator("h1 em").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Hello there");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await api<{ content: string; revision: number; author: string }>("GET", `/artifacts/${made.id}`)).content).toContain("<h1>Hello there</h1>");
  expect(await api<{ revision: number; author: string }>("GET", `/artifacts/${made.id}`)).toMatchObject({ revision: 2, author: "user" });
  // ⌘Z undoes it, ⇧⌘Z redoes it.
  const content = async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content;
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(content).toContain("<h1>Welcome <em>in</em></h1>");
  await expect(frame.locator("h1")).toHaveText("Welcome in");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(content).toContain("<h1>Hello there</h1>");
});

test("undo and redo in a web page hold while its saves are on their way", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Slow saves", content: "<h1>Welcome</h1>" });
  const content = async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content;
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  // The edit is saved at once, but its answer reaches the page a second later, after the undo made meanwhile.
  let saves = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const n = ++saves;
    const response = await route.fetch();
    if (n === 1) await new Promise((r) => setTimeout(r, 1000));
    await route.fulfill({ response });
  });
  await frame.locator("h1").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Hello there");
  await page.keyboard.press("Enter");
  await expect.poll(content).toContain("<h1>Hello there</h1>");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(content).toContain("<h1>Welcome</h1>");
  await expect(frame.locator("h1")).toHaveText("Welcome");
  await expect.poll(() => saves).toBe(2);
  await page.waitForTimeout(100); // The late answer has been read by the page.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(content).toContain("<h1>Hello there</h1>");
  await expect(frame.locator("h1")).toHaveText("Hello there");

  // An undo and a redo pressed one after the other, before the page has reloaded; the undo's save is slow to arrive.
  await page.unroute(`**/api/artifacts/${made.id}`);
  saves = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++saves === 1) await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await frame.locator("h1").evaluate(async () => {
    const press = (shiftKey: boolean) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, shiftKey, bubbles: true, cancelable: true }));
    press(false);
    for (const end = Date.now() + 50; Date.now() < end; );
    press(true);
  });
  await expect.poll(() => saves).toBe(2);
  await page.waitForTimeout(700);
  expect(await content()).toContain("<h1>Hello there</h1>");
  await expect(frame.locator("h1")).toHaveText("Hello there");
  // Both are still in the history.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(content).toContain("<h1>Welcome</h1>");
});

test("a redo pressed while the undo's page is loading is not lost", async ({ page }) => {
  // The page presses redo itself, as the user would: while the undone page loads, before the editor's script has run.
  const redo = 'dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, shiftKey: true }))';
  const made = await mcp<{ id: string }>("create_artifact", {
    project_id: projectId,
    kind: "html",
    title: "Quick keys",
    content: `<h1>Welcome</h1><script>if (document.querySelector("h1").textContent === "Welcome") ${redo};</script>`,
  });
  const saved: string[] = [];
  page.on("request", (r) => r.method() === "PATCH" && saved.push(/<h1>(.*)<\/h1>/.exec(JSON.parse(r.postData()!).content)![1]!));
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const type = async (text: string) => {
    await frame.locator("h1").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  await type("Hello there");
  await expect.poll(() => saved).toEqual(["Hello there"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved).toEqual(["Hello there", "Welcome", "Hello there"]);
  await expect(frame.locator("h1")).toHaveText("Hello there");

  // And in the last moment of the page the undo replaces.
  await type("Hello again");
  await expect.poll(() => saved.length).toBe(4);
  await frame.locator("h1").evaluate(() => addEventListener("pagehide", () => dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, shiftKey: true }))));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved.slice(3)).toEqual(["Hello again", "Hello there", "Hello again"]);
  await expect(frame.locator("h1")).toHaveText("Hello again");
});

test("every undo and redo of a quick run counts in a web page, which has the keyboard again after", async ({ page, context }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Quick run", content: "<h1>0</h1><p>Body</p>" });
  const content = async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content;
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const STEPS = 12;
  for (let i = 1; i <= STEPS; i++) {
    await frame.locator("h1").dblclick();
    await page.keyboard.type(String(i));
    await page.keyboard.press("Enter");
    await expect(frame.locator("h1")).toHaveText(String(i));
  }
  await expect.poll(content).toBe(`<h1>${STEPS}</h1><p>Body</p>`);
  // Slow, so that keys land between a page and the one that takes its place.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  const run = async (keys: string, times: number) => {
    for (let i = 0; i < times; i++) {
      await page.keyboard.press(keys);
      await page.waitForTimeout(i * 2);
    }
  };
  // Never as many as there are, so that a key that counted twice would show.
  await run("ControlOrMeta+z", 11);
  await expect.poll(content).toBe("<h1>1</h1><p>Body</p>");
  await expect(frame.locator("h1")).toHaveText("1");
  await run("ControlOrMeta+Shift+z", 9);
  await expect.poll(content).toBe("<h1>10</h1><p>Body</p>");
  await expect(frame.locator("h1")).toHaveText("10");

  // The focus is in the page again, unless the user took it elsewhere while the page loaded.
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  await expect.poll(focused).toBe("IFRAME");
  await expect.poll(() => frame.locator("h1").evaluate(() => document.hasFocus())).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByRole("button", { name: "Phone" }).focus();
  await expect(frame.locator("h1")).toHaveText("9");
  await page.waitForTimeout(300);
  await expect(page.getByRole("button", { name: "Phone" })).toBeFocused();
});

test("the palette opened while a web page reloads gives the page the keyboard back", async ({ page }) => {
  let hold: Promise<void> | null = null;
  await page.route("https://cdn.jsdelivr.net/**", async (route) => {
    await hold;
    await route.fulfill({ contentType: "text/javascript", headers: { "cache-control": "no-store" }, body: "" });
  });
  await mcp("update_project", { project_id: projectId, artifact_cdns: true });
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Slow page", content: '<h1>Before</h1><script src="https://cdn.jsdelivr.net/npm/slow@1/slow.js"></script>' });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  await frame.locator("h1").dblclick();
  await page.keyboard.type("After");
  await page.keyboard.press("Enter");
  await expect(frame.locator("h1")).toHaveText("After");
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  let release!: () => void;
  hold = new Promise((r) => (release = r));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(focused).toBe("DIV");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  release();
  await expect(frame.locator("h1")).toHaveText("Before");
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect.poll(focused).toBe("IFRAME");
  await mcp("update_project", { project_id: projectId, artifact_cdns: false });
});

test("strokes drawn while a canvas is being saved are kept, and only the newest waiting save is sent", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "canvas", title: "Slow canvas", content: JSON.stringify({ elements: [] }) });
  const stored = async () => (JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content) as { elements: unknown[] }).elements.length;
  const gate = () => {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { open, opened };
  };
  const [arrival, answer] = [gate(), gate()];
  const sent: number[] = [];
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    // The page hears of its second save, by its answer or by reading it, only when the test says so.
    if (route.request().method() !== "PATCH") {
      if (sent.length > 1) await answer.opened;
      return route.continue();
    }
    const n = sent.push((JSON.parse(JSON.parse(route.request().postData()!).content) as { elements: unknown[] }).elements.length);
    if (n === 1) await arrival.opened;
    const response = await route.fetch();
    if (n === 2) await answer.opened;
    await route.fulfill({ response });
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const board = page.getByRole("article", { name: "Slow canvas" }).locator(".excalidraw");
  await expect(board.locator("canvas.interactive")).toBeVisible();
  await page.waitForTimeout(500);
  const box = (await board.locator("canvas.interactive").boundingBox())!;
  const draw = async (n: number) => {
    await page.keyboard.press("r");
    await page.mouse.move(box.x + 330 + n * 70, box.y + box.height - 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 380 + n * 70, box.y + box.height - 150, { steps: 4 });
    await page.mouse.up();
  };
  await board.locator("canvas.interactive").click({ position: { x: 700, y: 300 } });
  // The first save is held on its way while two more strokes are drawn, each long enough after the last to be saved.
  await draw(0);
  await expect.poll(() => sent).toEqual([1]);
  await draw(1);
  await page.waitForTimeout(1000);
  await draw(2);
  await page.waitForTimeout(1000);
  arrival.open();
  await expect.poll(stored).toBe(3);
  await page.waitForTimeout(300); // Nothing older lands after it.
  expect(await stored()).toBe(3);
  expect(sent).toEqual([1, 3]);
  // A stroke drawn before the page hears of a save stays, and is saved in its turn.
  await draw(3);
  answer.open();
  await expect.poll(stored).toBe(4);
  await page.waitForTimeout(1000);
  expect(await stored()).toBe(4);
});

test("edits to a design's frame made faster than they are saved are all kept, and undone one by one", async ({ page }) => {
  const made = await mcp<{ id: string; key: string }>("create_artifact", {
    project_id: projectId,
    kind: "design",
    title: "Quick edits",
    content: JSON.stringify({
      frames: [
        { name: "Dot", content: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><circle id="dot" cx="200" cy="200" r="60" fill="#E8572A"/></svg>' },
        { name: "Page", kind: "html", width: 600, height: 400, content: "<h1>Welcome</h1>" },
      ],
    }),
  });
  const read = async (i: number) => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[i].content as string;
  const x = async () => Number(/translate\(([-\d.]+)/.exec(await read(0))?.[1] ?? 0);
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  await page.locator('[data-frame="dot"]').click();
  const dot = page.getByTestId("svg-drawing").locator("circle#dot");
  await dot.click();
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(x).toBeGreaterThan(0);
  const first = await x();
  // From here the first save is slow to arrive, the others a little.
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH") await new Promise((r) => setTimeout(r, ++sent === 1 ? 700 : 150));
    await route.continue();
  });
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(100);
  }
  await expect.poll(() => sent).toBe(6);
  // Each is made to the one before it: the dot goes on to the right through every iteration kept.
  const path = async () => {
    const f = JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0] as { content: string; iterations: { content: string }[] };
    return [...f.iterations, f].map((i) => Number(/translate\(([-\d.]+)/.exec(i.content)?.[1] ?? 0));
  };
  await expect.poll(async () => (await path()).length).toBe(8);
  const xs = await path();
  expect(xs.every((at, i) => i === 0 || at > xs[i - 1]! + 1), xs.join(" ")).toBe(true);
  // Each undo takes back one edit, however fast they come.
  for (let i = 0; i < 7; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => sent).toBe(13);
  await expect.poll(x).toBe(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(x).toBe(first);
  // An agent's change ends both: an undo would write over it.
  await mcp("update_artifact", { artifact_id: made.id, ops: [{ op: "update_frame", frame: "dot", content: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect id="agent" width="50" height="50"/></svg>' }] });
  await expect(page.getByTestId("svg-drawing").locator("rect#agent")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Redo" })).toBeDisabled();

  // In a page frame, whose keys come as messages: an undo and a redo in one moment.
  await page.getByRole("list", { name: "Frames" }).getByRole("listitem").nth(1).click();
  const frame = page.frameLocator('[data-testid="html-page"]');
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  await frame.locator("h1").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Hello there");
  await page.keyboard.press("Enter");
  await expect.poll(() => read(1)).toContain("<h1>Hello there</h1>");
  sent = 0;
  await frame.locator("h1").evaluate(() => {
    for (const shiftKey of [false, true]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, shiftKey, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => sent).toBe(2);
  await page.waitForTimeout(1000);
  expect(await read(1)).toContain("<h1>Hello there</h1>");
  await expect(frame.locator("h1")).toHaveText("Hello there");
});

test("a save that is never answered is given up on, says so, and lets the page go on", async ({ page }) => {
  await page.clock.install();
  /** The first save is never answered; the others go on. */
  const silent = async (id: string) => {
    let sent = 0;
    await page.route(`**/api/artifacts/${id}`, async (route) => {
      if (route.request().method() === "PATCH" && ++sent === 1) return;
      await route.continue();
    });
    return () => sent;
  };
  const alert = page.getByRole("alert");
  const sheet = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "sheet", title: "Silent sheet", content: JSON.stringify({ columns: ["Name"], rows: [["One"], ["Two"]] }) });
  const cells = await silent(sheet.id);
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${sheet.id}`);
  const cell = (row: number) => page.locator(`[data-cell="${row}:0"]`);
  const type = async (row: number, text: string) => {
    await cell(row).click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  await type(0, "Uno");
  await expect.poll(cells).toBe(1);
  await type(1, "Dos");
  await page.clock.runFor(31_000);
  // An edit to a sheet is made to the one before it, so the one behind goes too.
  await expect(alert).toContainText("slate did not answer within 30 seconds, so your last change may not be saved. The edits made right after it were not saved either.");
  await expect(cell(0)).toHaveText("One");
  await expect(cell(1)).toHaveText("Two");
  await type(1, "Again");
  await expect.poll(async () => (JSON.parse((await api<{ content: string }>("GET", `/artifacts/${sheet.id}`)).content) as { rows: unknown[][] }).rows).toEqual([["One"], ["Again"]]);
  // It has the user's version to copy, which nothing else holds: it stays until they are done with it.
  await expect(page.getByRole("button", { name: "Copy your version" })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);

  // A web page's next save is the whole page: it goes, and makes good the one before it.
  const web = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Silent page", content: "<h1>Welcome</h1><p>Body</p>" });
  const pages = await silent(web.id);
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${web.id}`);
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const frame = page.frameLocator('[data-testid="html-page"]');
  const write = async (selector: string, text: string) => {
    await frame.locator(selector).dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  await write("h1", "Hello");
  await expect.poll(pages).toBe(1);
  await write("p", "Text");
  await page.clock.runFor(31_000);
  await expect.poll(async () => (await api<{ content: string }>("GET", `/artifacts/${web.id}`)).content).toBe("<h1>Hello</h1><p>Text</p>");
  await expect(alert).toHaveCount(0);
});

test("a revision restored while a save waits stays, with the save before it in the history", async ({ page }) => {
  const box = (id: string) => ({ type: "rectangle", id, x: 0, y: 0, width: 80, height: 60 });
  const kinds = {
    html: ["<h1>First</h1>", "<h1>Two</h1>"],
    sheet: [JSON.stringify({ columns: ["Name"], rows: [["First"]] }), JSON.stringify({ columns: ["Name"], rows: [["Two"]] })],
    markdown: ["First\n\n- [ ] One", "Two\n\n- [ ] One"],
    canvas: [JSON.stringify({ elements: [box("First")] }), JSON.stringify({ elements: [box("Two")] })],
  };
  for (const [kind, [first, second]] of Object.entries(kinds)) {
    const title = `Restored ${kind}`;
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content: first });
    await mcp("update_artifact", { artifact_id: made.id, content: second });
    let held = 0;
    await page.route(`**/api/artifacts/${made.id}`, async (route) => {
      if (route.request().method() === "PATCH") {
        held++;
        await new Promise((r) => setTimeout(r, 1500));
      }
      await route.continue();
    });
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    const doc = page.getByRole("article", { name: title });
    const heading = page.frameLocator('[data-testid="html-page"]').locator("h1");
    if (kind === "markdown") await doc.getByRole("checkbox").click();
    else if (kind === "canvas") {
      const surface = doc.locator("canvas.interactive");
      await expect(surface).toBeVisible();
      await page.waitForTimeout(500);
      const at = (await surface.boundingBox())!;
      await surface.click({ position: { x: 900, y: 600 } });
      await page.keyboard.press("r");
      await page.mouse.move(at.x + 330, at.y + 200);
      await page.mouse.down();
      await page.mouse.move(at.x + 380, at.y + 250, { steps: 4 });
      await page.mouse.up();
    } else {
      if (kind === "html") {
        await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
        await heading.dblclick();
        await page.keyboard.press("ControlOrMeta+a");
      } else await doc.locator('[data-cell="0:0"]').click();
      await page.keyboard.type("Mine");
      await page.keyboard.press("Enter");
    }
    await expect.poll(() => held).toBe(1);
    await doc.getByTitle("Show or hide the history").click();
    await doc.getByRole("complementary", { name: "History" }).getByRole("listitem").last().getByRole("button").click();
    await doc.getByRole("button", { name: "Restore this revision" }).click();
    const at = (revision?: number) => api<{ content: string; revision: number }>("GET", `/artifacts/${made.id}${revision ? `?revision=${revision}` : ""}`);
    await expect.poll(async () => (await at()).revision, { timeout: 8000 }).toBe(4);
    expect((await at()).content).toContain("First");
    // The save made before it is a revision of its own.
    const mine = (await at(3)).content;
    if (kind === "markdown") expect(mine).toContain("- [x] One");
    else if (kind === "canvas") expect((JSON.parse(mine) as { elements: unknown[] }).elements).toHaveLength(2);
    else expect(mine).toContain("Mine");
    await expect(doc).not.toContainText("This is revision 1.");
    if (kind === "html") await expect(heading).toHaveText("First");
    else if (kind !== "canvas") await expect(doc).toContainText("First");
  }
});

test("a save that failed is no longer spoken of once a later one of the whole page went through", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Made good", content: "<h1>Welcome</h1><p>Body</p>" });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const n = ++sent;
    await new Promise((r) => setTimeout(r, 600));
    return n === 1 ? route.fulfill(BROKEN) : route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const frame = page.frameLocator('[data-testid="html-page"]');
  for (const [selector, text] of [["h1", "Hello"], ["p", "Text"]] as const) {
    await frame.locator(selector).dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("alert")).toContainText("disk I/O error");
  await expect.poll(async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).toBe("<h1>Hello</h1><p>Text</p>");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a save that fails again is counted, and one that held several edits once", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Fails again", content: "<h1>Welcome</h1><p>Body</p>" });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    // The first is on its way until the page is left.
    if (++sent > 1) await route.fulfill(BROKEN);
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  const write = async (text: string) => {
    await page.frameLocator('[data-testid="html-page"]').locator("h1").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  for (const text of ["One", "Two", "Three"]) await write(text);
  await expect.poll(() => sent).toBe(1);
  // The last edit comes from the frame a moment after its key.
  await page.waitForTimeout(500);
  // The page is left, and stays: those waiting go as one.
  await page.evaluate(() => void window.dispatchEvent(new Event("pagehide")));
  const said = page.getByRole("alert").locator("span");
  await expect(said).toHaveText("disk I/O error");
  expect(sent).toBe(2);
  await page.waitForTimeout(1200);
  await write("Four");
  await expect(said).toHaveText("disk I/O error. This happened 2 times.");
});

test("an artifact left and opened again while its saves wait shows them, and goes on after them", async ({ page }) => {
  /** Its first two saves take a while to arrive. */
  const open = async (kind: string, title: string, content: string) => {
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content });
    let sent = 0;
    await page.route(`**/api/artifacts/${made.id}`, async (route) => {
      if (route.request().method() === "PATCH" && ++sent <= 2) await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    return { doc: page.getByRole("article", { name: title }), content: async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content };
  };
  const awayAndBack = async (title: string) => {
    await page.getByRole("button", { name: "Back to artifacts" }).click();
    await page.getByRole("list", { name: "Artifacts" }).getByRole("button", { name: new RegExp(title) }).click();
  };

  const sheet = await open("sheet", "Away from a sheet", JSON.stringify({ columns: ["Name"], rows: [["a"], ["b"], ["c"]] }));
  const cell = (row: number) => sheet.doc.locator(`[data-cell="${row}:0"]`);
  await cell(0).click();
  await sheet.doc.getByRole("button", { name: "Row", exact: true }).click();
  await cell(1).click();
  await page.keyboard.type("New");
  await page.keyboard.press("Enter");
  await awayAndBack("Away from a sheet");
  await expect(cell(1)).toHaveText("New");
  await cell(2).click();
  await page.keyboard.type("Later");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (JSON.parse(await sheet.content()) as { rows: unknown[][] }).rows, { timeout: 10_000 }).toEqual([["a"], ["New"], ["Later"], ["c"]]);
  await expect(cell(2)).toHaveText("Later");

  const canvas = await open("canvas", "Away from a canvas", JSON.stringify({ elements: [] }));
  const surface = canvas.doc.locator("canvas.interactive");
  const draw = async (n: number) => {
    await expect(surface).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await surface.boundingBox())!;
    await surface.click({ position: { x: 700, y: 500 } });
    await page.keyboard.press("r");
    await page.mouse.move(box.x + 330 + n * 70, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 380 + n * 70, box.y + 250, { steps: 4 });
    await page.mouse.up();
  };
  await draw(0);
  await awayAndBack("Away from a canvas");
  await draw(1);
  const strokes = async () => (JSON.parse(await canvas.content()) as { elements: unknown[] }).elements.length;
  await expect.poll(strokes, { timeout: 10_000 }).toBe(2);
  await page.waitForTimeout(1800);
  expect(await strokes()).toBe(2);
});

test("keeping an earlier iteration of a frame is an edit that can be undone", async ({ page }) => {
  const svg = (id: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle id="${id}" cx="200" cy="200" r="60"/></svg>`;
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Kept", content: JSON.stringify({ frames: [{ name: "Dot", content: svg("first") }] }) });
  await mcp("update_artifact", { artifact_id: made.id, ops: [{ op: "update_frame", frame: "dot", content: svg("second") }] });
  const content = async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0].content as string;
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.locator('[data-frame="dot"]').click();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeDisabled();
  await page.getByRole("button", { name: "Earlier iteration" }).click();
  await page.getByRole("button", { name: "Keep this one" }).click();
  await expect.poll(content).toBe(svg("first"));
  const drawing = page.getByTestId("svg-drawing");
  await expect(drawing.locator("circle#first")).toBeVisible();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(content).toBe(svg("second"));
  await expect(drawing.locator("circle#second")).toBeVisible();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(content).toBe(svg("first"));
});

test("an earlier iteration kept shows at once, and the next edit is made to it", async ({ page }) => {
  const svg = (id: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle id="${id}" cx="200" cy="200" r="60"/></svg>`;
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Kept slowly", content: JSON.stringify({ frames: [{ name: "Dot", content: svg("first") }] }) });
  await mcp("update_artifact", { artifact_id: made.id, ops: [{ op: "update_frame", frame: "dot", content: svg("second") }] });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++sent === 1) await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.locator('[data-frame="dot"]').click();
  await page.getByRole("button", { name: "Earlier iteration" }).click();
  await page.getByRole("button", { name: "Keep this one" }).click();
  const drawing = page.getByTestId("svg-drawing");
  await expect(drawing.locator("circle#first")).toBeVisible({ timeout: 2000 });
  await drawing.locator("circle#first").click();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => sent, { timeout: 8000 }).toBe(2);
  await expect.poll(async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).frames[0].content).toMatch(/id="first".*translate/);
});

test("what is not saved yet is still sent when the page is left", async ({ page }) => {
  // The first save goes to a server that never answers. (Playwright's own routes do not follow a request out of a page.)
  const silent = createServer(() => {}).listen(0, "127.0.0.1");
  await new Promise((r) => silent.once("listening", r));
  await page.addInitScript((port) => {
    const real = window.fetch;
    const w = window as unknown as { held?: boolean };
    window.fetch = (url, init) => {
      if (init?.method !== "PATCH" || w.held) return real(url, init);
      w.held = true;
      return real(`http://127.0.0.1:${port}/`, { mode: "no-cors" });
    };
  }, (silent.address() as { port: number }).port);
  const held = () => page.evaluate(() => (window as unknown as { held?: boolean }).held === true);
  const content = async (id: string) => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${id}`)).content) as { rows: unknown[][]; elements: unknown[] };

  // An edit to a sheet, waiting for the one before it.
  const sheet = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "sheet", title: "Left early", content: JSON.stringify({ columns: ["Name"], rows: [["One"], ["Two"]] }) });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${sheet.id}`);
  await page.locator('[data-cell="0:0"]').click();
  await page.keyboard.type("Uno");
  await page.keyboard.press("Enter");
  await expect.poll(held).toBe(true);
  await page.keyboard.type("Dos");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-cell="1:0"]')).toHaveText("Dos");
  await page.goto("about:blank");
  await expect.poll(async () => (await content(sheet.id)).rows[1]).toEqual(["Dos"]);

  // A stroke drawn a moment ago, while the save of the one before it is on its way.
  const drawn = async (title: string) => {
    const canvas = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "canvas", title, content: JSON.stringify({ elements: [] }) });
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${canvas.id}`);
    const board = page.locator(".excalidraw canvas.interactive");
    await expect(board).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await board.boundingBox())!;
    await board.click({ position: { x: 700, y: 300 } });
    for (const n of [0, 1]) {
      await page.keyboard.press("r");
      await page.mouse.move(box.x + 330 + n * 70, box.y + box.height - 200);
      await page.mouse.down();
      await page.mouse.move(box.x + 380 + n * 70, box.y + box.height - 150, { steps: 4 });
      await page.mouse.up();
      if (n === 0) await expect.poll(held).toBe(true);
    }
    return canvas.id;
  };
  const left = await drawn("Left drawing");
  await page.goto("about:blank");
  await expect.poll(async () => (await content(left)).elements.length).toBe(2);

  // Sent that way it still says what it was made to: it does not write over what the artifact has become.
  const became = await drawn("Left behind");
  await mcp("update_artifact", { artifact_id: became, kind: "markdown", content: "# Now a document\n" });
  await page.goto("about:blank");
  await new Promise((r) => setTimeout(r, 500));
  expect(await api("GET", `/artifacts/${became}`)).toMatchObject({ kind: "markdown", content: "# Now a document\n", revision: 2 });
  silent.close();
});

test("what waits when the page is left goes as one save, whether or not the one on its way was saved", async ({ page }) => {
  // Counts the saves, and holds the answer to the first: it is saved, or it is lost before the server has it.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    // The edits a page's frame has told of: one just typed may not have come yet.
    const w = window as unknown as { edits: number };
    w.edits = 0;
    window.addEventListener("message", (e) => void (["text", "html"].includes((e.data as { type?: string }).type ?? "") && w.edits++));
    const real = window.fetch;
    window.fetch = (url, init) => {
      if (init?.method !== "PATCH") return real(url, init);
      const sent = JSON.parse(localStorage.sent ?? "[]") as unknown[];
      localStorage.sent = JSON.stringify([...sent, { body: init.body, keepalive: init.keepalive === true }]);
      if (sent.length > 0) return real(url, init);
      const never = new Promise<Response>(() => {});
      return localStorage.first === "lost" ? never : real(url, { ...init, signal: null }).then(() => {
        localStorage.landed = "yes";
        return never;
      });
    };
  });
  const sent = () => page.evaluate(() => JSON.parse(localStorage.sent ?? "[]") as { body: string; keepalive: boolean }[]);
  const content = async (id: string) => (await api<{ content: string }>("GET", `/artifacts/${id}`)).content;
  const circle = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><circle id="dot" cx="200" cy="200" r="60"/></svg>';
  const filler = "x".repeat(40_000);

  for (const first of ["landed", "lost"] as const) {
    const open = async (kind: string, body: string) => {
      const title = `One save ${kind} ${first}`;
      const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind, title, content: body });
      await page.goto(`${base}/?project=${projectId}`);
      await page.evaluate((f) => {
        localStorage.removeItem("sent");
        localStorage.removeItem("landed");
        localStorage.first = f;
      }, first);
      await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
      return { id: made.id, doc: page.getByRole("article", { name: title }) };
    };
    const held = () => expect.poll(() => page.evaluate((f) => (f === "lost" ? JSON.parse(localStorage.sent ?? "[]").length === 1 : localStorage.landed === "yes"), first)).toBe(true);
    /** Leaves, and gives the saves made as it did. */
    const leave = async () => {
      expect(await sent()).toHaveLength(1);
      await page.goto(`${base}/?project=${projectId}`);
      const after = (await sent()).slice(1);
      expect(after.every((s) => s.keepalive)).toBe(true);
      return after.map((s) => JSON.parse(s.body) as { ops?: { op: string }[]; expectedRevision?: number });
    };

    // A row, and an edit in it: the second means another cell without the first.
    const sheet = await open("sheet", JSON.stringify({ columns: ["Name"], rows: [["a"], ["b"], ["c"]] }));
    const type = async (row: number, text: string) => {
      await sheet.doc.locator(`[data-cell="${row}:0"]`).click();
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    };
    await type(2, "C");
    await held();
    await sheet.doc.locator('[data-cell="0:0"]').click();
    await sheet.doc.getByRole("button", { name: "Row", exact: true }).click();
    await type(1, "New");
    // With the one on its way, which says what the others are numbered on and is made once.
    expect((await leave()).map((s) => s.ops!.length)).toEqual([3]);
    await expect.poll(async () => JSON.parse(await content(sheet.id)).rows).toEqual([["a"], ["New"], ["b"], ["C"]]);

    // Each save of a page is the whole of it, and a browser has no room for two of these.
    const web = await open("html", `<h1>Welcome</h1><p>Body</p><!-- ${filler} -->`);
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    const frame = page.frameLocator('[data-testid="html-page"]');
    let edits = 0;
    const write = async (selector: string, text: string) => {
      await frame.locator(selector).dblclick();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
      edits++;
      await expect.poll(() => page.evaluate(() => (window as unknown as { edits: number }).edits)).toBe(edits);
    };
    await write("h1", "One");
    await held();
    await write("p", "Two");
    await write("h1", "Three");
    expect(await leave()).toHaveLength(1);
    await expect.poll(async () => (await content(web.id)).slice(0, 30)).toBe("<h1>Three</h1><p>Two</p><!-- x");

    // Ticks are one text, sent against both revisions the document may be at.
    const list = await open("markdown", "- [ ] one\n- [ ] two\n- [ ] three\n");
    const boxes = list.doc.getByRole("checkbox");
    await boxes.nth(0).click();
    await held();
    await boxes.nth(1).click();
    await boxes.nth(2).click();
    await expect(boxes.nth(2)).toBeChecked();
    expect((await leave()).map((s) => s.expectedRevision).sort()).toEqual([1, 2]);
    await expect.poll(() => content(list.id)).toBe("- [x] one\n- [x] two\n- [x] three\n");

    // The nudges of a frame each hold it whole: the last is enough.
    const board = await open("design", JSON.stringify({ frames: [{ name: "Dot", content: circle }] }));
    await page.locator('[data-frame="dot"]').click();
    await page.getByTestId("svg-drawing").locator("circle#dot").click();
    await page.keyboard.press("ArrowDown");
    await held();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const shown = await page.getByTestId("svg-drawing").locator("circle#dot").evaluate((el) => el.outerHTML);
    expect((await leave()).map((s) => s.ops!.length)).toEqual([1]);
    const place = (svg: string) => /translate\([^)]*\)/.exec(svg)?.[0];
    expect(place(shown)).toBeTruthy();
    await expect.poll(async () => place(JSON.parse(await content(board.id)).frames[0].content)).toBe(place(shown));
  }
});

test("a text saved in the editor while an edit made in the page waits is not replaced by it", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "By its source", content: "<h1>Welcome</h1><p>Body</p>" });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++sent === 1) await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
  await page.frameLocator('[data-testid="html-page"]').locator("h1").dblclick();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("In place");
  await page.keyboard.press("Enter");
  await expect.poll(() => sent).toBe(1);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit source" }).click();
  const text = page.getByRole("textbox", { name: "Content" });
  await expect(text).toHaveValue("<h1>In place</h1><p>Body</p>");
  await text.fill("<h1>From the source</h1>");
  await page.getByRole("button", { name: /^Save/ }).click();
  // Its own edit saved meanwhile is no rewrite to ask about.
  await expect(text).toHaveCount(0, { timeout: 8000 });
  expect(sent).toBe(2);
  expect(await api("GET", `/artifacts/${made.id}`)).toMatchObject({ content: "<h1>From the source</h1>", revision: 3 });
});

test("a text saved in the editor as the page is left is put on this page's own edits, not on a revision of someone else's that has shown", async ({ page }) => {
  // The edit made in the page is never answered, so the Save behind it still waits when the page is left. It is lost on
  // its way, or it lands.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const real = window.fetch;
    window.fetch = (url, init) => {
      if (init?.method !== "PATCH") return real(url, init);
      const sent = JSON.parse(localStorage.sent ?? "[]") as unknown[];
      localStorage.sent = JSON.stringify([...sent, JSON.parse(String(init.body)).expectedRevision ?? null]);
      if (sent.length > 0) return real(url, init);
      if (localStorage.first === "lands") void real(url, { ...init, signal: null });
      return new Promise<Response>(() => {});
    };
  });
  const sent = () => page.evaluate(() => JSON.parse(localStorage.sent ?? "[]") as (number | null)[]);
  for (const other of ["agent", "another tab", "lands", null] as const) {
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: `Left at Save ${other}`, content: "<h1>Welcome</h1><p>Body</p>" });
    await page.goto(`${base}/?project=${projectId}`);
    await page.evaluate((first) => {
      localStorage.removeItem("sent");
      localStorage.first = first;
    }, other === "lands" ? "lands" : "lost");
    await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    await page.frameLocator('[data-testid="html-page"]').locator("h1").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("In place");
    const landed = other === "lands" ? page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/api/artifacts/${made.id}`)) : null;
    await page.keyboard.press("Enter");
    await landed;
    await expect.poll(sent).toEqual([null]);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    await page.getByRole("textbox", { name: "Content" }).fill("<h1>From the source</h1>");
    await page.getByRole("button", { name: /^Save/ }).click();
    if (other === "agent" || other === "another tab") {
      const read = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/api/artifacts/${made.id}`));
      if (other === "agent") await mcp("update_artifact", { artifact_id: made.id, content: "<h1>By another</h1>" });
      else await api("PATCH", `/artifacts/${made.id}`, { content: "<h1>By another</h1>" });
      await (await read).finished();
      await page.waitForTimeout(200);
    }
    await page.goto(`${base}/?project=${projectId}`);
    expect((await sent()).slice(1).sort()).toEqual(other === null ? [1, 2] : other === "lands" ? [2] : [1]);
    await expect
      .poll(async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content)
      .toBe(other === null || other === "lands" ? "<h1>From the source</h1>" : "<h1>By another</h1>");
  }
});

/**
 * Another address of slate, which keeps each save from it until `let` is called; or, with `late`, its answer. Unlike a route of Playwright's, which
 * stops a request before the browser's cache has a part in it.
 */
async function slowSaves(late = false) {
  const held: (() => void)[] = [];
  const proxy = createHttp((req, res) => {
    const saves = req.method === "PATCH" || req.url!.endsWith("/restore");
    const pass = () => {
      const on = httpRequest(`${base}${req.url}`, { method: req.method, headers: { ...req.headers, host: new URL(base).host, ...(req.headers.origin ? { origin: base } : {}) } }, (answer) => {
        const give = () => {
          res.writeHead(answer.statusCode!, answer.headers);
          answer.pipe(res);
        };
        if (late && saves) held.push(give);
        else give();
      });
      on.on("error", () => res.destroy());
      res.on("close", () => on.destroy());
      req.pipe(on);
    };
    if (saves && !late) held.push(pass);
    else pass();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => proxy.once("listening", r));
  return {
    url: `http://127.0.0.1:${(proxy.address() as { port: number }).port}`,
    held: () => held.length,
    let: () => held.splice(0).forEach((pass) => pass()),
    close: () => {
      proxy.close();
      proxy.closeAllConnections();
    },
  };
}

test("a newer revision is heard of while a save has no answer, and the text editor says so", async ({ page }) => {
  const slow = await slowSaves();
  try {
    const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Heard of", content: "<h1>Welcome</h1><p>Body</p>" });
    await page.goto(`${slow.url}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
    const doc = page.getByRole("article", { name: "Heard of" });
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    await page.frameLocator('[data-testid="html-page"]').locator("h1").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("In place");
    await page.keyboard.press("Enter");
    await expect.poll(slow.held).toBe(1);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    const text = page.getByRole("textbox", { name: "Content" });
    await expect(text).toHaveValue("<h1>In place</h1><p>Body</p>");
    await text.fill("<h1>From the source</h1>");
    const read = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/api/artifacts/${made.id}`), { timeout: 5000 });
    await mcp("update_artifact", { artifact_id: made.id, content: "<h1>By the agent</h1>" });
    await read;
    await expect(doc.getByRole("status").filter({ hasText: "Rewritten by an agent while you were editing: it is now at revision 2" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save over revision 2" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    slow.let();

    // The page's own edits, saved one after the other while the text is written, are no one else's.
    const own = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Its own", content: "<h1>Welcome</h1><p>Body</p>" });
    await page.goto(`${slow.url}/?project=${projectId}&view=artifacts&artifact=${own.id}`);
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    for (const [selector, words] of [["h1", "One"], ["p", "Two"]] as const) {
      const el = page.frameLocator('[data-testid="html-page"]').locator(selector);
      await el.dblclick();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(words);
      await page.keyboard.press("Enter");
      await expect(el).toHaveText(words);
    }
    await expect.poll(slow.held).toBe(1);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    await expect(text).toHaveValue("<h1>One</h1><p>Two</p>");
    slow.let();
    await expect.poll(slow.held).toBe(1);
    await expect(page.getByTitle("Show or hide the history")).toContainText("Revision 2");
    await page.waitForTimeout(500);
    await expect(page.getByText("while you were editing")).toHaveCount(0);
    slow.let();
    await expect(page.getByTitle("Show or hide the history")).toContainText("Revision 3");
    await expect(page.getByText("while you were editing")).toHaveCount(0);
  } finally {
    slow.close();
  }
});

test("the text editor tells of a revision it does not hold, also of the page's own, and not of its own Save", async ({ page }) => {
  const slow = await slowSaves();
  const late = await slowSaves(true);
  const rewritten = page.getByText("while you were editing");
  const text = page.getByRole("textbox", { name: "Content" });
  const get = (id: string) => api<{ revision: number; title: string; content: string }>("GET", `/artifacts/${id}`);
  const open = (at: string, id: string) => page.goto(`${at}/?project=${projectId}&view=artifacts&artifact=${id}`);
  try {
    // Renamed while an edit made in the page is on its way: that one lands with the new title, which Save would put back.
    const html = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "html", title: "Old title", content: "<h1>Welcome</h1><p>Body</p>" });
    await open(slow.url, html.id);
    await page.getByRole("group", { name: "The page" }).getByRole("button", { name: "Edit" }).click();
    await page.frameLocator('[data-testid="html-page"]').locator("h1").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("In place");
    await page.keyboard.press("Enter");
    await expect.poll(slow.held).toBe(1);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    await expect(text).toHaveValue("<h1>In place</h1><p>Body</p>");
    await api("PATCH", `/artifacts/${html.id}`, { title: "New title" });
    await expect(rewritten).toBeVisible();
    slow.let();
    await expect.poll(async () => (await get(html.id)).revision).toBe(3);
    await expect(page.getByRole("button", { name: "Save over revision 3" })).toBeVisible();
    await page.waitForTimeout(400);
    await expect(rewritten).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    // A revision being restored, and the text it is restored over opened meanwhile.
    const doc = await mcp<{ id: string }>("create_artifact", { project_id: projectId, title: "Restored late", content: "First\n" });
    await mcp("update_artifact", { artifact_id: doc.id, content: "Second\n" });
    await open(slow.url, doc.id);
    await page.getByTitle("Show or hide the history").click();
    await page.getByRole("complementary", { name: "History" }).getByRole("listitem").last().getByRole("button").click();
    await page.getByRole("button", { name: "Restore this revision" }).click();
    await expect.poll(slow.held).toBe(1);
    await page.getByRole("button", { name: "Back to current" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(text).toHaveValue("Second\n");
    slow.let();
    await expect(page.getByRole("button", { name: "Save over revision 3" })).toBeVisible();
    await expect(rewritten).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    // A Save called off that lands all the same: the text opened again meanwhile does not have it.
    const off = await mcp<{ id: string }>("create_artifact", { project_id: projectId, title: "Called off", content: "First\n" });
    await open(slow.url, off.id);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await text.fill("Second\n");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(slow.held).toBe(1);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(text).toHaveValue("First\n");
    slow.let();
    await expect(page.getByRole("button", { name: "Save over revision 2" })).toBeVisible();
    await expect(rewritten).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();

    // Its own Save, which has landed and is not answered.
    await open(late.url, doc.id);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await text.fill("Mine\n");
    const read = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith(`/api/artifacts/${doc.id}`));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await (await read).finished();
    await page.waitForTimeout(400);
    await expect(rewritten).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Save over/ })).toHaveCount(0);
    late.let();
    await expect(text).toHaveCount(0);
    expect(await get(doc.id)).toMatchObject({ content: "Mine\n", revision: 4 });
  } finally {
    slow.close();
    late.close();
  }
});

test("a stroke drawn just before Edit as text is in the text", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "canvas", title: "Quick canvas", content: JSON.stringify({ elements: [] }) });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const surface = page.locator(".excalidraw canvas.interactive");
  await expect(surface).toBeVisible();
  await page.waitForTimeout(700);
  const box = (await surface.boundingBox())!;
  await surface.click({ position: { x: 700, y: 300 } });
  await page.keyboard.press("r");
  await page.mouse.move(box.x + 330, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 380, box.y + 450, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Edit as text" }).click();
  const count = (content: string) => (JSON.parse(content) as { elements: unknown[] }).elements.length;
  const text = page.getByRole("textbox", { name: "Content" });
  expect(count(await text.inputValue())).toBe(1);
  await expect.poll(async () => (await api<{ revision: number }>("GET", `/artifacts/${made.id}`)).revision).toBe(2);
  await page.waitForTimeout(400);
  await expect(page.getByText("while you were editing")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Save over/ })).toHaveCount(0);
  expect(count((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content)).toBe(1);
  // Nothing was typed: there is nothing to save, and leaving does not ask.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Back to artifacts" }).click();
  await expect(text).toHaveCount(0);
});

test("a drawing left and opened again keeps a stroke whose save then failed, and the next save holds it", async ({ page }) => {
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "canvas", title: "Failed stroke", content: JSON.stringify({ elements: [] }) });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() !== "PATCH" || ++sent > 1) return route.continue();
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill(BROKEN);
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const surface = page.locator(".excalidraw canvas.interactive");
  const draw = async (n: number) => {
    await expect(surface).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await surface.boundingBox())!;
    await surface.click({ position: { x: 700, y: 500 } });
    await page.keyboard.press("r");
    await page.mouse.move(box.x + 330 + n * 70, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 380 + n * 70, box.y + 250, { steps: 4 });
    await page.mouse.up();
  };
  const back = async () => {
    await page.getByRole("button", { name: "Back to artifacts" }).click();
    await page.getByRole("list", { name: "Artifacts" }).getByRole("button", { name: /Failed stroke/ }).click();
  };
  await draw(0);
  await back();
  await expect(page.getByRole("alert")).toContainText("disk I/O error", { timeout: 8000 });
  // It is told, and there, also when the page is left once more.
  await back();
  await expect(page.getByRole("alert")).toContainText("disk I/O error");
  await expect(page.getByRole("alert")).not.toContainText("This happened");
  await draw(1);
  await expect.poll(async () => JSON.parse((await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).elements.length).toBe(2);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a task ticked after one that was saved but never answered is saved too", async ({ page }) => {
  await page.clock.install();
  const made = await mcp<{ id: string }>("create_artifact", { project_id: projectId, kind: "markdown", title: "Unanswered tick", content: "- [ ] one\n- [ ] two\n" });
  let sent = 0;
  await page.route(`**/api/artifacts/${made.id}`, async (route) => {
    if (route.request().method() === "PATCH" && ++sent === 1) return void (await route.fetch());
    await route.continue();
  });
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.id}`);
  const boxes = page.getByRole("article", { name: "Unanswered tick" }).getByRole("checkbox");
  await boxes.nth(0).click();
  await expect.poll(() => sent).toBe(1);
  await boxes.nth(1).click();
  await page.clock.runFor(31_000);
  await expect.poll(async () => (await api<{ content: string }>("GET", `/artifacts/${made.id}`)).content).toBe("- [x] one\n- [x] two\n");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(boxes.nth(1)).toBeChecked();
});

test("a site of several files runs from its own path, sandboxed: its module script, styles, image and pages, but not slate's API", async ({ page }) => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
  const files = {
    "index.html": '<!doctype html><link rel="stylesheet" href="style.css"><h1>Home</h1><img alt="dot" src="img/dot.png"><a href="about.html">About</a><a href="kit.zip" download>Get the kit</a><p id="out">waiting</p><script type="module" src="./app.js"></script>',
    "about.html": "<!doctype html><h1>About us</h1>",
    "style.css": "h1 { color: rgb(200, 0, 0); }",
    "img/dot.png": png,
    "kit.zip": "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
    "app.js": `import { word } from "./lib.js";
      const out = document.getElementById("out");
      out.textContent = word;
      fetch("data.json").then((r) => r.json()).then((d) => { out.textContent += " " + d.n; });
      fetch("/api/workspaces").then(() => { out.dataset.api = "read"; }, () => { out.dataset.api = "blocked"; });`,
    "lib.js": 'export const word = "loaded";',
    "data.json": '{"n": 42}',
  };
  const made = await mcp<{ id: string; key: string; site_url: string }>("create_artifact", { project_id: projectId, kind: "site", title: "Shop", content: JSON.stringify({ files }) });
  expect(made.site_url).toContain(`/sites/${made.key}/`);
  await page.goto(`${base}/?project=${projectId}&view=artifacts&artifact=${made.key}`);
  const site = page.frameLocator('iframe[title="Shop"]');
  await expect(site.getByRole("heading", { name: "Home" })).toHaveCSS("color", "rgb(200, 0, 0)");
  await expect(site.locator("#out")).toHaveText("loaded 42");
  await expect(site.locator("#out")).toHaveAttribute("data-api", "blocked");
  expect(await site.getByRole("img", { name: "dot" }).evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(page.getByText("8 files")).toBeVisible();
  // Its links work; the file list opens a page.
  await site.getByRole("link", { name: "About" }).click();
  await expect(site.getByRole("heading", { name: "About us" })).toBeVisible();
  await page.getByRole("button", { name: "Files" }).click();
  await page.getByRole("list", { name: "Files" }).getByRole("button", { name: "index.html" }).click();
  await expect(site.getByRole("heading", { name: "Home" })).toBeVisible();
  // At a phone's width, the site is not reloaded: it stays on the page it was on.
  await site.getByRole("link", { name: "About" }).click();
  await page.getByRole("group", { name: "Screen size" }).getByRole("button", { name: "Phone" }).click();
  await expect(page.locator('iframe[title="Shop"]')).toHaveCSS("width", "390px");
  await expect(site.getByRole("heading", { name: "About us" })).toBeVisible();
  await page.getByRole("group", { name: "Screen size" }).getByRole("button", { name: "Phone" }).click();
  await page.getByRole("list", { name: "Files" }).getByRole("button", { name: "index.html" }).click();
  await expect(site.getByRole("heading", { name: "Home" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "site.png") });
  // The whole site downloads as one zip.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download .zip" }).click()]);
  expect(download.suggestedFilename()).toBe("shop.zip");
  // And a page of it may offer its own files.
  const [own] = await Promise.all([page.waitForEvent("download"), site.getByRole("link", { name: "Get the kit" }).click()]);
  expect(own.suggestedFilename()).toBe("kit.zip");

  // An agent writes a file: the open site reloads with it.
  await mcp("update_artifact", { artifact_id: made.key, ops: [{ op: "put_file", path: "lib.js", content: 'export const word = "updated";' }] });
  await expect(site.locator("#out")).toHaveText("updated 42");
  // Opened in a tab of its own, it is still sandboxed: no access to slate.
  const tab = await page.context().newPage();
  await tab.goto(`${base}/sites/${made.key}/`);
  await expect(tab.locator("#out")).toHaveAttribute("data-api", "blocked");
  expect(await tab.evaluate(() => { try { return localStorage.length; } catch { return "denied"; } })).toBe("denied");
  await tab.close();
});

test("an artifact downloads as a PDF, a design's chosen frames apart; without a browser on the machine, its layout is printed from a tab", async ({ page, context }) => {
  const plan = await mcp<{ key: string }>("create_artifact", { project_id: projectId, title: "Paper plan", content: PLAN });
  const frame = (name: string, chosen: boolean) => ({ name, chosen, content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="#176855"/></svg>' });
  const board = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Paper marks", picture: false, content: JSON.stringify({ frames: [frame("One", true), frame("Two", false)] }) });
  let browser: unknown = { name: "Google Chrome", path: "/x" };
  await page.route("**/api/health", async (route) => {
    const health = (await (await route.fetch()).json()) as object;
    await route.fulfill({ json: { ...health, browser } });
  });
  const asked: string[] = [];
  let answer: Parameters<Parameters<Parameters<typeof page.route>[1]>[0]["fulfill"]>[0] = { contentType: "application/pdf", headers: { "content-disposition": 'attachment; filename="paper-marks.pdf"' }, body: "%PDF" };
  await page.route("**/api/artifacts/*/pdf*", async (route) => {
    asked.push(new URL(route.request().url()).search);
    await route.fulfill(answer);
  });
  const more = async (item: string) => {
    await page.getByRole("button", { name: "More actions" }).click();
    return page.getByRole("menuitem", { name: item, exact: true });
  };

  await page.goto(`${base}/${board.key.split("-")[0]}/artifacts/${board.key}`);
  const [download] = await Promise.all([page.waitForEvent("download"), more("PDF, all frames").then((m) => m.click())]);
  expect(download.suggestedFilename()).toBe("paper-marks.pdf");
  await Promise.all([page.waitForEvent("download"), more("PDF, chosen frames").then((m) => m.click())]);
  expect(asked).toEqual(["", "?frames=chosen"]);

  await page.goto(`${base}/${plan.key.split("-")[0]}/artifacts/${plan.key}`);
  await more("Download PDF");
  for (const scheme of SHOTS ? (["light", "dark"] as const) : []) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: path.join(SHOTS!, `pdf-menu-${scheme}.png`) });
  }
  await page.keyboard.press("Escape");
  // A frame is missing from it: it downloads, and that is said.
  const note = "The PDF is missing 1 frame that could not be drawn: Résumé. Its page says why.";
  answer = { contentType: "application/pdf", headers: { "content-disposition": 'attachment; filename="paper-marks.pdf"', "slate-note": encodeURIComponent(note) }, body: "%PDF" };
  await Promise.all([page.waitForEvent("download"), more("Download PDF").then((m) => m.click())]);
  const missing = page.getByRole("alert").filter({ hasText: note });
  await expect(missing.getByRole("link")).toHaveCount(0);
  for (const scheme of SHOTS ? (["light", "dark"] as const) : []) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: path.join(SHOTS!, `pdf-missing-${scheme}.png`) });
  }
  await missing.getByRole("button", { name: "Dismiss" }).click();
  // It fails: said in place, with the way to print it from here.
  answer = { status: 503, json: { error: { code: "browser", message: "Google Chrome could not make the PDF: it took too long" } } };
  await (await more("Download PDF")).click();
  const notice = page.getByRole("alert").filter({ hasText: "it took too long" });
  await expect(notice.getByRole("link", { name: "Print it from this browser" })).toHaveAttribute("href", `/print.html?artifact=${plan.key}&print`);
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toBeHidden();

  // None at all: the menu opens the layout, which opens the print dialog.
  browser = null;
  await page.reload();
  await context.addInitScript(() => {
    window.print = () => void (document.documentElement.dataset.asked = "yes");
  });
  const [tab] = await Promise.all([context.waitForEvent("page"), more("Download PDF").then((m) => m.click())]);
  await expect(tab.locator("html")).toHaveAttribute("data-asked", "yes");
  await expect(tab.getByRole("heading", { name: "Launch plan", exact: true })).toBeVisible();
  await expect(tab.locator(".figure svg")).toHaveCount(2);
  await expect(tab).toHaveTitle("Paper plan");
});

test("a design printed from a tab waits for its pages: their pictures and fonts are in when the print dialog opens", async ({ page, context }) => {
  await api("PATCH", `/projects/${projectId}`, { artifactCdns: true });
  try {
    const html = `<style>@font-face{font-family:Slow;src:url(https://unpkg.com/slow.woff2)}p{font-family:Slow}</style><p>Words</p><img src="https://unpkg.com/slow.png" width="40" height="40">`;
    const board = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Paper pages", picture: false, content: JSON.stringify({ frames: [{ name: "Home", kind: "html", width: 300, height: 200, content: html }] }) });
    const answered: string[] = [];
    await context.route("https://unpkg.com/**", async (route) => {
      const url = route.request().url();
      // The font is asked for once the page has loaded its words, and takes longest.
      await new Promise((r) => setTimeout(r, url.endsWith("woff2") ? 1_200 : 400));
      answered.push(url);
      await route.fulfill({ status: 404, body: "" });
    });
    let printed: string[] | null = null;
    await page.exposeFunction("printed", () => void (printed ??= [...answered]));
    await page.addInitScript(() => {
      window.print = () => (window as unknown as { printed: () => void }).printed();
    });
    await page.goto(`${base}/print.html?artifact=${board.key}&print`);
    await expect.poll(() => printed, { timeout: 15_000 }).not.toBeNull();
    expect([...printed!].sort()).toEqual(["https://unpkg.com/slow.png", "https://unpkg.com/slow.woff2"]);
  } finally {
    await api("PATCH", `/projects/${projectId}`, { artifactCdns: false });
  }
});

test("another local page cannot hold slate's pages in a frame, nor tell which there are", async ({ page }) => {
  const board = await mcp<{ key: string }>("create_artifact", { project_id: projectId, kind: "design", title: "Paper framed", picture: false, content: JSON.stringify({ frames: [{ name: "Home", kind: "html", width: 300, height: 200, content: "<p>Words</p>" }] }) });
  const paths = [`/pages/${board.key}/home?print`, `/pages/${board.key}/none?print`, `/print.html?artifact=${board.key}`];
  // What a page elsewhere sees of each address, in a frame and in an object, which shows its own content for one that fails.
  const probe = `<script>
    const see = (tag, url) => new Promise((done) => {
      const el = document.createElement(tag), seen = [];
      for (const type of ["load", "error"]) el.addEventListener(type, () => seen.push(type));
      addEventListener("message", (e) => e.source === el.contentWindow && seen.push(e.data));
      el[tag === "object" ? "data" : "src"] = url;
      document.body.append(el);
      setTimeout(() => done([tag, ...seen, el.contentWindow?.length ?? null].join(" ")), 1500);
    });
    onload = async () => { document.title = JSON.stringify(await Promise.all(${JSON.stringify(paths.map((p) => base + p))}.map((u) => Promise.all(["iframe", "object"].map((t) => see(t, u)))))); };
  </script><body>`;
  const elsewhere = createHttp((req, res) => void res.setHeader("content-type", "text/html").setHeader("content-security-policy", req.url === "/sandboxed" ? "sandbox allow-scripts" : "").end(probe));
  await new Promise<void>((done) => void elsewhere.listen(0, "127.0.0.1", done));
  try {
    for (const from of ["/", "/sandboxed"]) {
      await page.goto(`http://127.0.0.1:${(elsewhere.address() as { port: number }).port}${from}`);
      await expect(page).toHaveTitle(/^\[/);
      const [there, none, layout] = JSON.parse(await page.title()) as string[][];
      expect(there, from).toEqual(none);
      expect(there!.join(), from).not.toContain("ready to print");
      expect(page.frames().slice(1).filter((f) => f.url().startsWith(base)), `${from} ${String(layout)}`).toEqual([]);
    }
  } finally {
    elsewhere.close();
  }
});

test("a layout printed from a tab loads nothing its project does not allow, and is whole: drawings, diagrams, fonts and live pages", async ({ page, context }) => {
  const make = (kind: string, title: string, content: unknown) => mcp<{ key: string }>("create_artifact", { project_id: projectId, kind, title, picture: false, content: typeof content === "string" ? content : JSON.stringify(content) });
  const outside: string[] = [];
  await context.route((url) => url.origin !== base, async (route) => {
    outside.push(route.request().url());
    await route.fulfill({ status: 404, body: "" });
  });
  const refused: string[] = [];
  page.on("console", (m) => /Content Security Policy/.test(m.text()) && refused.push(m.text()));
  await page.addInitScript(() => {
    window.print = () => void (document.documentElement.dataset.asked = "yes");
  });
  const open = async (key: string) => {
    await page.goto(`${base}/print.html?artifact=${key}&print`);
    await expect(page.locator("html")).toHaveAttribute("data-asked", "yes", { timeout: 9_000 });
  };

  await open((await make("canvas", "Paper drawing", { elements: [{ type: "rectangle", x: 0, y: 0, width: 300, height: 100, label: { text: "Shop" } }] })).key);
  await expect(page.locator("svg").first()).toBeVisible();
  // Its letters are slate's own copy of the font, in the drawing; the copy on Excalidraw's CDN, named as well, is refused.
  expect(await page.locator("svg").first().locator("style").evaluateAll((all) => all.some((s) => /font-family: Excalifont[^}]*url\(data:font/.test(s.textContent ?? "")))).toBe(true);
  expect(await page.evaluate(() => [...document.fonts].some((f) => f.family === "Excalifont" && f.status === "loaded"))).toBe(true);
  refused.length = 0;

  // Its page runs its own script, in an origin that is nobody's.
  const html = `<p id="p">Still</p><script>document.getElementById("p").textContent = "Ran as " + origin;</script>`;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="#176855"/></svg>';
  await open((await make("design", "Paper live", { frames: [{ name: "Home / 1?", kind: "html", width: 300, height: 200, content: html }, { name: "Mark", content: svg }] })).key);
  await expect(page.frameLocator('iframe[title="Home / 1?"]').getByText("Ran as null")).toBeVisible();
  expect(await page.locator('img[alt="Mark"]').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await open((await make("markdown", "Paper words", "# Words\n\n```mermaid\nflowchart LR\n  A --> B\n```\n")).key);
  await expect(page.locator(".figure svg")).toBeVisible();
  expect(await page.evaluate(() => [...document.fonts].some((f) => f.status === "loaded" && /Atkinson/.test(f.family)))).toBe(true);
  expect(refused).toEqual([]);

  await open((await make("markdown", "Paper spy", "Words.\n\n![Tracker](https://example.com/spy.png)\n")).key);
  await expect(page.locator(".missing", { hasText: "Tracker" })).toBeVisible();
  expect(refused.some((r) => r.includes("https://example.com/spy.png"))).toBe(true);
  expect(outside).toEqual([]);
});
