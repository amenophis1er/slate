/**
 * A project without a repository against the built server (`pnpm -r build` first): made from a name, its repository
 * views hidden, given a repository later. SLATE_E2E_SHOTS=<dir> also saves screenshots there.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

async function api<T = Record<string, unknown>>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${route}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? null : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** The page as it is, wide and narrow, light and dark. */
async function shots(page: Page, name: string, into?: () => Promise<unknown>) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of [["wide", { width: 1440, height: 900 }], ["narrow", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(viewport);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await into?.();
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${scheme}.png`) });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
}

test.beforeAll(async () => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), "slate-e2e-norepo-")));
  mkdirSync(path.join(home, "ws", "app"), { recursive: true });
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "home", rootPath: path.join(home, "ws") });
  await api("POST", "/projects", { workspaceId: ws.id, name: "app", path: path.join(home, "ws", "app") });
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

test("a project is made from a name, works without a repository and gets one later", async ({ page }) => {
  // From the palette to the form; a name is enough.
  await page.goto(`${base}/`);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: "New project" }).click();
  const form = page.getByRole("form", { name: "New project" });
  await expect(form.getByRole("button", { name: "Create project" })).toBeDisabled();
  await expect(form.getByRole("textbox", { name: "Project name" })).toBeFocused();
  await form.getByRole("textbox", { name: "Project name" }).fill("Trip to Lisbon");
  await shots(page, "new-project");

  // A folder that is not there is refused, and said under the form.
  await form.getByRole("textbox", { name: "Repository folder (optional)" }).fill(path.join(home, "ws", "nope"));
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByRole("alert")).toContainText("does not exist");
  await form.getByRole("textbox", { name: "Repository folder (optional)" }).fill("");
  // As is a name the workspace has.
  await form.getByRole("textbox", { name: "Project name" }).fill("App");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(form.getByRole("alert")).toContainText("already has the project 'app'");
  await shots(page, "name-taken");
  await form.getByRole("textbox", { name: "Project name" }).fill("Trip to Lisbon");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/[A-Z]+\/board$/);

  const trip = (await api<{ id: string; key: string; name: string; path: string; noRepository: boolean }[]>("GET", "/projects")).find((p) => p.name === "Trip to Lisbon")!;
  expect(trip.noRepository).toBe(true);
  const add = (title: string, more = {}) => api<{ id: string; key: string }>("POST", "/items", { projectId: trip.id, title, ...more });
  const train = await add("Book the night train", { status: "in_motion", milestone: "Before we go", priority: 3, refs: [{ type: "url", target: "https://www.cp.pt" }] });
  await add("Reserve the flat in Alfama", { status: "done", milestone: "Before we go" });
  await add("Dinner on the first evening", { status: "planned", milestone: "There" });
  await add("Day trip to Sintra", { milestone: "There", tags: ["idea"] });
  await api("POST", `/projects/${trip.id}/artifacts`, { title: "Budget", kind: "sheet", content: JSON.stringify({ columns: ["Item", "Cost"], rows: [["Train", 120]] }) });

  // Its pages are a project's, but for Architecture.
  await expect(page.getByText("Book the night train")).toBeVisible();
  const links = page.locator(".st-sidebar-links").first();
  for (const name of ["Overview", "Board", "Roadmap", "Artifacts"]) await expect(links.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(links.getByRole("button", { name: "Architecture" })).toHaveCount(0);
  await shots(page, "board");
  for (const view of ["overview", "roadmap", "artifacts"]) {
    await page.goto(`${base}/${trip.key}${view === "overview" ? "" : `/${view}`}`);
    await expect(links.getByRole("button", { name: "Artifacts", exact: true })).toBeVisible();
    await shots(page, view);
  }

  // An item offers no file to attach.
  await page.goto(`${base}/${trip.key}/board?item=${train.key}`);
  await page.getByRole("button", { name: "Reference", exact: true }).click();
  await expect(page.getByLabel("Ref type").locator("option")).toHaveText(["URL", "Commit", "Pull request", "Artifact"]);
  await shots(page, "item");

  // Settings: only what does not need a repository, and a place to give one.
  await page.goto(`${base}/${trip.key}/settings`);
  const folder = page.getByRole("textbox", { name: "Repository folder" });
  await expect(folder).toHaveValue("");
  await expect(page.getByText("Move items from git activity")).toHaveCount(0);
  await expect(page.getByText("Let pages and designs load from public CDNs")).toBeVisible();
  await shots(page, "settings", () => folder.evaluate((el) => el.scrollIntoView({ block: "center" })));

  // It gets a repository: the folder has a file in it, so it stays and the page says so; the Architecture tab appears.
  writeFileSync(path.join(trip.path, "tickets.txt"), "x");
  const repo = path.join(home, "ws", "trip");
  mkdirSync(path.join(repo, "docs", "architecture"), { recursive: true });
  writeFileSync(path.join(repo, "docs", "architecture", "system.md"), "# System\n");
  await folder.fill(repo);
  await page.getByRole("button", { name: "Save project details" }).click();
  await expect(page.getByRole("status").filter({ hasText: "so it stays" })).toContainText(trip.path);
  await expect(page.getByText("Move items from git activity")).toBeVisible();
  await expect(links.getByRole("button", { name: "Architecture" })).toBeVisible();
  await shots(page, "repository-attached", () => folder.evaluate((el) => el.scrollIntoView({ block: "center" })));
  expect(existsSync(path.join(trip.path, "tickets.txt"))).toBe(true);
  await links.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByText("Book the night train")).toBeVisible();
});

test("deleting a project or a workspace says which of slate's folders stay", async ({ page }) => {
  const make = async (workspaceId: string, name: string) => {
    const made = await api<{ key: string; path: string }>("POST", "/projects", { workspaceId, name });
    writeFileSync(path.join(made.path, "notes.txt"), "x");
    return made;
  };
  mkdirSync(path.join(home, "other"));
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "other", rootPath: path.join(home, "other") });
  const [a, b, c] = [await make(ws.id, "Hiring"), await make(ws.id, "Garden"), await make(ws.id, "Taxes")];
  const said = page.getByRole("status").filter({ hasText: "Deleted." });

  await page.goto(`${base}/${a.key}/settings`);
  await page.getByRole("button", { name: "Delete project" }).click();
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(said).toContainText(a.path);
  await expect(said).toBeInViewport();
  await shots(page, "project-deleted");

  await page.goto(`${base}/${b.key}/settings/workspace`);
  await expect(said).toHaveCount(0);
  await page.getByRole("button", { name: "Delete workspace" }).click();
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(said).toContainText(b.path);
  await expect(said).toContainText(c.path);
  await expect(said).toBeInViewport();
  for (const { path: folder } of [a, b, c]) expect(existsSync(path.join(folder, "notes.txt"))).toBe(true);
  // Gone once another page is opened.
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(said).toHaveCount(0);
});
