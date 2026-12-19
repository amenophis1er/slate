/**
 * The component touch map against the built server (`pnpm -r build` first): a fixture repository with
 * a docs/architecture model (facts.json packages and a components.json component) and commits that
 * mention items of two milestones. Checks the drawer's Components field and the Architecture tab's
 * "Touched by milestone" heat map. SLATE_E2E_SHOTS=<dir> also saves light and dark screenshots there.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
let repo: string;
let projectId: string;
const ids: Record<string, string> = {};

const FACTS = {
  schema: 1,
  nodes: [
    { id: "package:@app/core", kind: "package", label: "@app/core", file: "packages/core/package.json", attrs: { dir: "packages/core" } },
    { id: "package:@app/ui", kind: "package", label: "@app/ui", file: "packages/ui/package.json", attrs: { dir: "packages/ui" } },
  ],
  edges: [],
};
const components = (label: string) => ({
  schema: 1,
  components: [{ id: "views", label, purpose: "The React views", files: ["packages/ui/src/components/**"] }],
  edges: [],
});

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
const run = (...args: string[]) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: GIT_ENV, encoding: "utf8" });
let tick = 0;
/** Writes `files` and records them in one fixture revision with `message`. */
function change(message: string, files: string[]): void {
  tick++;
  for (const f of files) {
    mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    writeFileSync(path.join(repo, f), String(tick));
  }
  run("add", "-A");
  const date = new Date(Date.UTC(2026, 8, 1 + tick, 12)).toISOString();
  execFileSync("git", ["-c", "commit.gpgsign=false", "commit", "-q", "-m", message], { cwd: repo, env: { ...GIT_ENV, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
}

test.beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "slate-e2e-touch-"));
  repo = path.join(home, "ws", "app");
  const docs = path.join(repo, "docs", "architecture");
  mkdirSync(docs, { recursive: true });
  writeFileSync(path.join(docs, "system.md"), "# System view\n\nThe packages.\n");
  writeFileSync(path.join(docs, "facts.json"), JSON.stringify(FACTS));
  writeFileSync(path.join(docs, "components.json"), JSON.stringify(components("Views")));
  run("init", "-q");
  change("chore: the model", []);

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [BIN, "start", "--port", String(port)], { env: { ...process.env, SLATE_HOME: path.join(home, "data") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = await api<{ id: string }>("POST", "/workspaces", { name: "e2e", rootPath: path.join(home, "ws") });
  projectId = (await api<{ id: string }>("POST", "/projects", { workspaceId: ws.id, name: "app", path: repo })).id;
  await api("PATCH", `/projects/${projectId}`, { milestones: ["Alpha", "Beta"] });
  const seed: [string, string, string | null][] = [["store", "Store the board", "Alpha"], ["views", "Draw the board", "Alpha"], ["later", "Ship it", "Beta"], ["quiet", "No commits yet", "Alpha"]];
  for (const [key, title, milestone] of seed) ids[key] = (await api<{ id: string }>("POST", "/items", { projectId, title, milestone })).id;

  change(`feat: the store\n\nslate: ${ids.store}`, ["packages/core/src/store.ts", "packages/core/src/db.ts", "packages/ui/src/api.ts"]);
  change(`feat: the views ${ids.views}`, ["packages/ui/src/components/Board.tsx", "packages/ui/src/components/Card.tsx", "packages/core/src/store.ts"]);
  change(`feat: more views ${ids.views}`, ["packages/ui/src/components/Column.tsx", "scripts/build.sh"]);
  change(`feat: ship ${ids.later}`, ["packages/core/src/ship.ts"]);
});

test.afterAll(() => {
  server?.kill();
  rmSync(home, { recursive: true, force: true });
});

const field = (page: Page) => page.getByRole("complementary", { name: "Item" }).getByRole("region", { name: "Components" });
const rowOf = (page: Page, key: string) => page.locator(`[data-touch] tr[data-component="${key}"]`);
const cells = (page: Page, key: string) => rowOf(page, key).locator("td");

test("the drawer lists the components an item's commits touched, and opens the touch map at one", async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}&item=${ids.views}`);
  const list = field(page);
  await expect(list.getByText("Components", { exact: true })).toBeVisible();
  await expect(list.locator("li")).toHaveText([/Views\s*3 files/, /@app\/core\s*1 file/, /Other\s*1 file/]);
  await expect(list.locator('[data-component="component:views"]')).toHaveAttribute("title", /2 commits, 3 files\npackages\/ui\/src\/components\/Board\.tsx/);
  if (SHOTS) await page.getByRole("complementary", { name: "Item" }).screenshot({ path: path.join(SHOTS, "touch-drawer-light.png") });

  // An item without commits has no Components field.
  await page.goto(`${base}/?project=${projectId}&item=${ids.quiet}`);
  await expect(page.getByRole("complementary", { name: "Item" }).getByText("No commits yet")).toBeVisible();
  await expect(field(page)).toHaveCount(0);

  await page.goto(`${base}/?project=${projectId}&item=${ids.views}`);
  await field(page).getByRole("button", { name: /^Views: 3 files/ }).click();
  await expect(page).toHaveURL(/\/architecture\//);
  await expect(page).toHaveURL(/\/architecture\/_touched/);
  await expect(page).toHaveURL(/milestone=Alpha/);
  await expect(rowOf(page, "component:views")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Touched by milestone" })).toHaveAttribute("aria-selected", "true");
});

test("the touch map shades components by items and files, per milestone", async ({ page }) => {
  await page.goto(`${base}/?project=${projectId}&view=architecture`);
  await page.getByRole("tablist", { name: "Architecture view" }).getByRole("tab", { name: "Touched by milestone" }).click();
  await expect(page).toHaveURL(/\/architecture\/_touched/);
  // Alpha is the current milestone: two items with commits, three commits.
  await expect(page.locator("[data-touch-summary]")).toHaveText("2 items, 3 commits, 4 components");
  await expect(page.locator("[data-touch] tbody th")).toHaveText(["@app/core", "Views", "@app/ui", "Other"]);
  await expect(cells(page, "package:@app/core")).toHaveText(["2", "2"]);
  await expect(cells(page, "component:views")).toHaveText(["1", "3"]);
  // Steps are thirds of the busiest component in each column.
  const steps = (key: string) => cells(page, key).evaluateAll((tds) => tds.map((td) => (td as HTMLElement).dataset.step));
  expect(await steps("package:@app/core")).toEqual(["3", "2"]);
  expect(await steps("component:views")).toEqual(["2", "3"]);
  expect(await steps("other")).toEqual(["2", "1"]);
  const fill = (key: string, n: number) => cells(page, key).nth(n).evaluate((td) => getComputedStyle(td).backgroundColor);
  const token = (name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  expect(await fill("package:@app/core", 0)).toBe(rgb(await token("--done")));
  expect(await fill("other", 1)).toBe(rgb(await token("--done-soft")));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "touch-map-light.png"), fullPage: true });

  await page.getByRole("button", { name: "Milestone: Alpha" }).click();
  await page.getByRole("option", { name: "Beta" }).click();
  await expect(page).toHaveURL(/milestone=Beta/);
  await expect(page.locator("[data-touch-summary]")).toHaveText("1 item, 1 commit, 1 component");
  await expect(page.locator("[data-touch] tbody th")).toHaveText(["@app/core"]);

  await page.getByRole("button", { name: "Milestone: Beta" }).click();
  await page.getByRole("option", { name: "All milestones" }).click();
  await expect(page.locator("[data-touch-summary]")).toHaveText("3 items, 4 commits, 4 components");
  await expect(cells(page, "package:@app/core")).toHaveText(["3", "3"]);
});

test("the touch map follows the model and new commits live", async ({ page }) => {
  await page.clock.install();
  await page.goto(`${base}/?project=${projectId}&view=architecture&arch=_touched&milestone=Alpha`);
  await expect(page.locator("[data-touch] tbody th")).toHaveText(["@app/core", "Views", "@app/ui", "Other"]);

  // A regenerated model is an architecture.changed event.
  writeFileSync(path.join(repo, "docs", "architecture", "components.json"), JSON.stringify(components("Board views")));
  await page.clock.runFor(1000);
  await expect(rowOf(page, "component:views").locator("th")).toHaveText("Board views", { timeout: 5000 });

  // A new commit sends no event: the 30 s commit poll picks it up.
  change(`fix: the quiet one ${ids.quiet}`, ["packages/ui/src/main.tsx"]);
  await page.clock.runFor(31_000);
  await expect(page.locator("[data-touch-summary]")).toHaveText("3 items, 4 commits, 4 components", { timeout: 5000 });
  await expect(cells(page, "package:@app/ui")).toHaveText(["2", "2"]);
});

test("dark theme", async ({ page }) => {
  test.skip(!SHOTS, "screenshots only");
  await page.goto(`${base}/?project=${projectId}&view=architecture&arch=_touched&milestone=Alpha&item=${ids.views}`);
  await expect(page.locator("[data-touch] tbody th").first()).toBeVisible();
  await page.getByRole("button", { name: /^Switch to (dark|light) mode$/ }).click();
  await expect(field(page).locator("li").first()).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS!, "touch-map-dark.png"), fullPage: true });
  await page.getByRole("complementary", { name: "Item" }).screenshot({ path: path.join(SHOTS!, "touch-drawer-dark.png") });
  await page.getByRole("button", { name: /^Switch to (dark|light) mode$/ }).click();
});
