/**
 * The Artifacts tab against the built server (`pnpm -r build` first): an agent makes and rewrites an artifact over MCP
 * while the page is open. SLATE_E2E_SHOTS=<dir> also saves light, dark and phone screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
  const tab = page.getByRole("tab", { name: "Artifacts" });
  await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
  await expect(tab).toHaveCount(0);

  // The agent writes; the tab arrives without a reload.
  const made = await mcp<{ id: string; revision: number }>("create_artifact", { project_id: projectId, item_id: itemKey, title: "Launch plan", content: PLAN });
  await mcp("create_artifact", { project_id: projectId, title: "Carrier research", content: "Notes so far.\n" });
  await tab.click();
  await expect(page).toHaveURL(/view=artifacts/);
  const rows = page.getByRole("list", { name: "Artifacts" }).getByRole("button");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Carrier research");
  await expect(rows.first()).toContainText("Not on an item");
  await expect(rows.nth(1)).toContainText("Launch plan");
  await expect(rows.nth(1)).toContainText(`${itemKey} Plan the launch`);
  await expect(rows.nth(1)).toContainText("Revision 1, by an agent");
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, "artifacts-list-light.png") });
  }

  await rows.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`artifact=${made.id}`));
  const doc = page.getByRole("article", { name: "Launch plan" });
  // The document's own first heading repeats the title, so it shows once.
  await expect(doc.getByRole("heading", { name: "Launch plan" })).toHaveCount(1);
  await expect(doc.getByRole("cell", { name: "Colis Privé" })).toBeVisible();
  await expect(doc).toContainText("Revision 1");
  await expect(doc.getByRole("checkbox")).toHaveCount(3);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-page-light.png"), fullPage: true });

  // An edit in place: the open page shows it, and says so.
  await mcp("update_artifact", { artifact_id: made.id, edits: [{ old: "- [ ] Shipping rates for the EU", new: "- [x] Shipping rates for the EU: Colis Privé" }], note: "Rates settled" });
  await expect(doc).toContainText("Shipping rates for the EU: Colis Privé");
  await expect(doc).toContainText("Updated to revision 2");
  await expect(doc.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(doc).toContainText("Revision 2", { timeout: 6000 });

  // Its item opens from the page, and lists it back.
  await doc.getByRole("button", { name: /Plan the launch/ }).click();
  await expect(page).toHaveURL(new RegExp(`item=${itemId}`));
  const field = page.getByRole("region", { name: "Artifacts" });
  await expect(field.getByRole("button")).toHaveText(/Launch plan/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "artifacts-item-light.png") });
  await page.keyboard.press("Escape");
  await page.goto(`${base}/?project=${projectId}&view=board&item=${itemId}`);
  await page.getByRole("region", { name: "Artifacts" }).getByRole("button", { name: /Launch plan/ }).click();
  await expect(page).toHaveURL(new RegExp(`view=artifacts&artifact=${made.id}$`));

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
  await mcp("delete_artifact", { artifact_id: made.id, confirm: true });
  await expect(page.getByRole("list", { name: "Artifacts" }).getByRole("button")).toHaveCount(1);
  await page.getByRole("list", { name: "Artifacts" }).getByRole("button").click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByRole("tab", { name: "Artifacts" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/view=artifacts/);
  expect(await api<unknown[]>("GET", `/projects/${projectId}/artifacts`)).toEqual([]);
});
